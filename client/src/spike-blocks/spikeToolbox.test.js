import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import * as Blockly from "blockly";
import { pythonGenerator } from "blockly/python";

import {
  ensureSpikeBlocksRegistered,
  generateSpikeCodeFromWorkspaceJson,
  SPIKE_EXTENSION_PACKS,
} from "./spikeToolbox.js";

function workspaceWith(blocks) {
  return JSON.stringify({
    blocks: {
      languageVersion: 0,
      blocks,
    },
  });
}

function startedProgram(block) {
  return workspaceWith([
    {
      type: "spike_when_started",
      id: "start",
      next: { block },
    },
  ]);
}

const continuousKeepaliveFooter = /runloop\.run\([\s\S]*_spike_actuator_keepalive\(\),\n\)\n$/;

function assertPythonCompiles(code) {
  const result = spawnSync(
    "python3",
    ["-c", "import sys; compile(sys.stdin.read(), '<generated-spike>', 'exec')"],
    { input: code, encoding: "utf8" },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

const spikeSimulatorPrelude = String.raw`
import asyncio
import sys
import types

events = []
stopped_ports = set()

class StubModule(types.ModuleType):
  def __getattr__(self, name):
    if name.isupper():
      return name
    def stub(*args, **kwargs):
      return 0
    return stub

def install_stub(name):
  module = StubModule(name)
  sys.modules[name] = module
  return module

for module_name in (
  "color",
  "color_sensor",
  "distance_sensor",
  "force_sensor",
  "orientation",
):
  install_stub(module_name)

motor = install_stub("motor")
motor.BRAKE = "BRAKE"
motor.COAST = "COAST"
motor.HOLD = "HOLD"
motor.CLOCKWISE = "CLOCKWISE"
motor.COUNTERCLOCKWISE = "COUNTERCLOCKWISE"
motor.SHORTEST_PATH = "SHORTEST_PATH"

def motor_run(port, velocity, *args, **kwargs):
  events.append(("run", port, velocity))

def motor_stop(port, *args, **kwargs):
  events.append(("stop", port))
  stopped_ports.add(port)

async def motor_finite(port, *args, **kwargs):
  events.append(("finite-start", port))
  while port not in stopped_ports:
    await asyncio.sleep(0)
  events.append(("finite-finished", port))

motor.run = motor_run
motor.stop = motor_stop
motor.run_for_time = motor_finite
motor.run_for_degrees = motor_finite
motor.run_to_absolute_position = motor_finite
motor.run_to_relative_position = motor_finite

motor_pair = install_stub("motor_pair")
motor_pair.PAIR_1 = 1

async def pair_finite(_pair, *args, **kwargs):
  events.append(("pair-finite-start",))
  while not stopped_ports:
    await asyncio.sleep(0)
  events.append(("pair-finite-finished",))

motor_pair.move_for_time = pair_finite
motor_pair.move_for_degrees = pair_finite
motor_pair.move_tank_for_degrees = pair_finite

def pair_stop(_pair, *args, **kwargs):
  events.append(("pair-stop",))

motor_pair.stop = pair_stop

runloop = install_stub("runloop")

async def sleep_ms(_milliseconds):
  await asyncio.sleep(0)

async def until(predicate, timeout=0):
  while not predicate():
    await asyncio.sleep(0)

def run(*awaitables):
  async def run_all():
    await asyncio.gather(*awaitables)
  asyncio.run(run_all())

runloop.sleep_ms = sleep_ms
runloop.until = until
runloop.run = run

hub = types.ModuleType("hub")
for hub_name in ("button", "light", "light_matrix", "motion_sensor", "port", "sound"):
  setattr(hub, hub_name, StubModule(f"hub.{hub_name}"))
sys.modules["hub"] = hub
`;

function assertPythonBehavior(code, assertionCode, setupCode = "") {
  const result = spawnSync(
    "python3",
    ["-c", "import sys; exec(compile(sys.stdin.read(), '<generated-spike>', 'exec'))"],
    {
      input: `${spikeSimulatorPrelude}\n${setupCode}\n${code}\n${assertionCode}\n`,
      encoding: "utf8",
      timeout: 10_000,
    },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
}

test("continuous actuator starts keep the generated Hub program alive", () => {
  const cases = [
    {
      name: "motor pair",
      block: {
        type: "spike_motor_pair_start",
        id: "pair-start",
        fields: { LEFT_PORT: "A", RIGHT_PORT: "B", STEERING: 0, SPEED: 50 },
      },
      command: /motor_pair\.move\(motor_pair\.PAIR_1, 0, velocity=_spike_velocity\(50\)\)/,
    },
    {
      name: "compact motor",
      block: {
        type: "spike_motor_start",
        id: "motor-start",
        fields: { PORT: "A", DIRECTION: "clockwise" },
      },
      command: /motor\.run\(port\.A, spike_signed_speed\("clockwise", _spike_motor_speed_A\)\)/,
    },
    {
      name: "motor power",
      block: {
        type: "spike_motor_start_power",
        id: "motor-power",
        fields: { PORT: "A", POWER: 80 },
      },
      command: /spike_motor_start_power\(port\.A, 80\)/,
    },
    {
      name: "motor speed",
      block: {
        type: "spike_motor_start_speed",
        id: "motor-speed",
        fields: { PORT: "A", SPEED: 65 },
      },
      command: /spike_motor_start_speed_value\(port\.A, 65\)/,
    },
    {
      name: "movement direction",
      block: {
        type: "spike_start_moving",
        id: "move-start",
        fields: { DIRECTION: "forward" },
      },
      command: /motor_pair\.move\(motor_pair\.PAIR_1, 0, velocity=spike_signed_speed\("forward",/,
    },
    {
      name: "movement steering",
      block: {
        type: "spike_start_moving_steering",
        id: "move-steering",
        fields: { STEERING: "30" },
      },
      command: /motor_pair\.move\(motor_pair\.PAIR_1, 30, velocity=_spike_velocity\(_spike_movement_default_speed\)\)/,
    },
    {
      name: "dual power",
      block: {
        type: "spike_movement_start_dual_power",
        id: "dual-power",
        fields: { LEFT: 30, RIGHT: 70 },
      },
      command: /spike_drive_tank\(30, 70, True\)/,
    },
    {
      name: "dual speed",
      block: {
        type: "spike_movement_start_dual_speed",
        id: "dual-speed",
        fields: { LEFT: 35, RIGHT: 75 },
      },
      command: /spike_drive_tank\(35, 75, False\)/,
    },
    {
      name: "steering power",
      block: {
        type: "spike_movement_start_steer_power",
        id: "steer-power",
        fields: { STEERING: "-30", POWER: 55 },
      },
      command: /motor_pair\.move\(motor_pair\.PAIR_1, -30, velocity=_spike_velocity\(55\)\)/,
    },
    {
      name: "steering speed",
      block: {
        type: "spike_movement_start_steer_speed",
        id: "steer-speed",
        fields: { STEERING: "60", SPEED: 60 },
      },
      command: /motor_pair\.move\(motor_pair\.PAIR_1, 60, velocity=_spike_velocity\(60\)\)/,
    },
  ];

  for (const { name, block, command } of cases) {
    const code = generateSpikeCodeFromWorkspaceJson(startedProgram(block));
    assert.match(code, command, `${name} should emit its continuous Hub command`);
    assert.match(
      code,
      continuousKeepaliveFooter,
      `${name} should keep the Hub program alive after its startup stack returns`,
    );
  }
});

test("continuous actuator tracking remains per motor until every motor stops", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    startedProgram({
      type: "spike_motor_start",
      id: "start-a",
      fields: { PORT: "A", DIRECTION: "clockwise" },
      next: {
        block: {
          type: "spike_motor_start",
          id: "start-b",
          fields: { PORT: "B", DIRECTION: "clockwise" },
          next: {
            block: {
              type: "spike_motor_stop",
              id: "stop-a",
              fields: { PORT: "A" },
            },
          },
        },
      },
    }),
  );

  assert.match(code, /_spike_active_motor_ports = set\(\)/);
  assert.match(code, /_spike_active_motor_ports\.add\(motor_port\)/);
  assert.match(code, /_spike_active_motor_ports\.discard\(motor_port\)/);
  assert.match(code, /spike_mark_motors_active\(port\.A\)/);
  assert.match(code, /spike_mark_motors_active\(port\.B\)/);
  assert.match(code, /spike_motor_stop\(port\.A\)/);
  assert.match(code, /while _spike_program_running and _spike_active_motor_ports:/);
  assert.match(code, continuousKeepaliveFooter);
});

test("an explicit stop releases a continuous actuator before the keepalive footer", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    startedProgram({
      type: "spike_motor_start_speed",
      id: "start-a",
      fields: { PORT: "A", SPEED: 60 },
      next: {
        block: {
          type: "spike_motor_stop",
          id: "stop-a",
          fields: { PORT: "A" },
        },
      },
    }),
  );

  assert.match(code, /spike_motor_start_speed_value\(port\.A, 60\)/);
  assert.match(code, /spike_motor_stop\(port\.A\)/);
  assert.match(code, /motor\.stop\(port, stop=stop_constant\)\n  spike_mark_motors_stopped\(port\)/);
  assert.match(code, continuousKeepaliveFooter);
  assert.doesNotMatch(code, /\nwhile True:\n/);
});

test("single-motor programs do not initialize an unrelated motor pair", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_motor_run_for_rotations",
            id: "run-motor",
            fields: { PORT: "A", DIRECTION: "clockwise", ROTATIONS: 1 },
          },
        },
      },
    ]),
  );

  assert.match(code, /motor\.run_for_degrees\(port\.A, 360, _spike_motor_speed_A\)/);
  assert.doesNotMatch(code, /motor_pair\.pair\(/);
  assert.doesNotMatch(code, continuousKeepaliveFooter);
});

test("detached statement blocks are not executed", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_motor_run_for_rotations",
            id: "connected-motor",
            fields: { PORT: "A", DIRECTION: "clockwise", ROTATIONS: 1 },
          },
        },
      },
      {
        type: "spike_motor_run_to_position",
        id: "detached-motor",
        x: 300,
        y: 300,
        fields: { PORT: "B", DIRECTION: "shortest path", POSITION: 90 },
      },
    ]),
  );

  assert.match(code, /motor\.run_for_degrees\(port\.A, 360, _spike_motor_speed_A\)/);
  assert.doesNotMatch(code, /run_to_absolute_position/);
  assert.doesNotMatch(code, /port\.B/);
});

test("movement programs initialize their configured motor pair on demand", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_move_for_rotations",
            id: "move",
            fields: { DIRECTION: "forward", ROTATIONS: 1 },
          },
        },
      },
    ]),
  );

  assert.match(
    code,
    /spike_ensure_drive_pair\(\)\n\s+await _spike_motor_await\(_spike_context, \(drive_base_left_port, drive_base_right_port\), motor_pair\.move_for_degrees/,
  );
  assert.doesNotMatch(code, /timer = Timer\(\)\n\s*motor_pair\.pair\(/);
  assert.doesNotMatch(code, continuousKeepaliveFooter);
});

test("motor pair reassignment invalidates the cached drive pair and active ports", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    startedProgram({
      type: "spike_set_movement_motors",
      id: "set-drive-pair",
      fields: { PAIR: "A+B" },
      next: {
        block: {
          type: "spike_motor_pair_start",
          id: "start-direct-pair",
          fields: {
            LEFT_PORT: "C",
            RIGHT_PORT: "D",
            STEERING: 0,
            SPEED: 50,
          },
          next: {
            block: {
              type: "spike_start_moving",
              id: "start-drive-pair",
              fields: { DIRECTION: "forward" },
              next: {
                block: {
                  type: "spike_motor_pair_stop",
                  id: "stop-direct-pair",
                  fields: { LEFT_PORT: "C", RIGHT_PORT: "D" },
                },
              },
            },
          },
        },
      },
    }),
  );

  assert.match(code, /_spike_paired_motor_ports = None/);
  assert.match(
    code,
    /if _spike_paired_motor_ports is not None:\n      motor_pair\.stop\(motor_pair\.PAIR_1\)\n      spike_mark_motors_stopped\(\*_spike_paired_motor_ports\)\n      motor_pair\.unpair\(motor_pair\.PAIR_1\)/,
  );
  assert.match(
    code,
    /spike_set_drive_base\("A\+B"\)[\s\S]*spike_pair_motors\(port\.C, port\.D\)[\s\S]*spike_ensure_drive_pair\(\)[\s\S]*spike_pair_motors\(port\.C, port\.D\)\n\s*motor_pair\.stop\(motor_pair\.PAIR_1\)/,
  );
  assert.equal(
    code.match(/motor_pair\.pair\(/g)?.length,
    1,
    "all PAIR_1 assignments should flow through spike_pair_motors",
  );
  assert.match(code, continuousKeepaliveFooter);
});


test("finite tank movement keeps unequal left and right speeds independent", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_movement_move_distance_at_speed",
            id: "tank-distance",
            fields: { DISTANCE: 2, UNIT: "rotations", LEFT: 25, RIGHT: 80 },
          },
        },
      },
    ]),
  );

  assert.match(
    code,
    /motor_pair\.move_tank_for_degrees\(motor_pair\.PAIR_1, int\(abs\(rotations\) \* 360\), _spike_velocity\(float\(left_speed\) \* direction\), _spike_velocity\(float\(right_speed\) \* direction\), stop=motor\.BRAKE, acceleration=1000, deceleration=1000\)/,
  );
  assert.match(code, /await spike_move_distance_at_speed\(_spike_context, 2, "rotations", 25, 80\)/);
  assert.doesNotMatch(code, /average_speed/);
  assert.doesNotMatch(
    code,
    /motor_pair\.move_for_degrees\(motor_pair\.PAIR_1, int\(abs\(rotations\) \* 360\), 0, velocity=_spike_velocity\(average_speed\)\)/,
  );
});

test("finite tank movement preserves signed left and right speeds after degrees", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_movement_move_distance_at_speed",
            id: "signed-tank-distance",
            fields: { DISTANCE: 10, UNIT: "cm", LEFT: -35, RIGHT: 60 },
          },
        },
      },
    ]),
  );

  assert.match(code, /rotations = spike_drive_rotations\(distance, unit\)/);
  assert.match(code, /direction = -1 if rotations < 0 else 1/);
  assert.match(code, /await spike_move_distance_at_speed\(_spike_context, 10, "cm", -35, 60\)/);
  assert.match(
    code,
    /move_tank_for_degrees\(motor_pair\.PAIR_1, int\(abs\(rotations\) \* 360\), _spike_velocity\(float\(left_speed\) \* direction\), _spike_velocity\(float\(right_speed\) \* direction\),/,
  );
});

test("finite tank movement applies negative distance to both wheel directions", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_movement_move_distance_at_speed",
            id: "reverse-tank-distance",
            fields: { DISTANCE: -2, UNIT: "rotations", LEFT: 25, RIGHT: 80 },
          },
        },
      },
    ]),
  );

  assert.match(code, /await spike_move_distance_at_speed\(_spike_context, -2, "rotations", 25, 80\)/);
  assert.match(code, /direction = -1 if rotations < 0 else 1/);
  assert.match(code, /_spike_velocity\(float\(left_speed\) \* direction\)/);
  assert.match(code, /_spike_velocity\(float\(right_speed\) \* direction\)/);
});

test("every registered SPIKE block has a working Python generator", () => {
  ensureSpikeBlocksRegistered();
  const blockTypes = Object.keys(Blockly.Blocks)
    .filter((type) => type.startsWith("spike_"))
    .sort();

  assert.ok(blockTypes.length >= 175);
  for (const type of blockTypes) {
    assert.equal(typeof pythonGenerator.forBlock[type], "function", `${type} is missing a generator`);
    const workspace = new Blockly.Workspace();
    try {
      pythonGenerator.init(workspace);
      const block = workspace.newBlock(type);
      const generated = pythonGenerator.blockToCode(block);
      const code = Array.isArray(generated) ? generated[0] : generated || "";
      assert.doesNotThrow(() => pythonGenerator.finish(code), `${type} failed to finish generation`);
    } finally {
      workspace.dispose();
    }
  }
});

test("hardware generators use Hub OS port constants and valid default pairs", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_motor_stop",
            id: "stop-motor",
            fields: { PORT: "C" },
            next: {
              block: {
                type: "spike_motor_pair_start",
                id: "pair",
                fields: { LEFT_PORT: "A", RIGHT_PORT: "A", STEERING: 0, SPEED: 50 },
              },
            },
          },
        },
      },
    ]),
  );

  assert.match(code, /spike_motor_stop\(port\.C\)/);
  assert.doesNotMatch(code, /spike_motor_stop\("C"\)/);
  assert.match(code, /spike_pair_motors\(port\.A, port\.B\)/);
  assert.match(code, /import .*random/);
  assert.match(code, /@@PYCOLLAB_HOST_BRIDGE@@/);
  assert.doesNotMatch(code, /from app import/);
});

test("color sensor helper blocks pass ports rather than strings", () => {
  ensureSpikeBlocksRegistered();
  const workspace = new Blockly.Workspace();
  try {
    pythonGenerator.init(workspace);
    const colorNumber = workspace.newBlock("spike_color_sensor_color_number");
    colorNumber.setFieldValue("D", "PORT");
    const rawChannel = workspace.newBlock("spike_color_sensor_raw_channel");
    rawChannel.setFieldValue("E", "PORT");

    assert.match(pythonGenerator.blockToCode(colorNumber)[0], /spike_color_number\(port\.D\)/);
    assert.match(pythonGenerator.blockToCode(rawChannel)[0], /spike_color_raw\(port\.E,/);
    pythonGenerator.finish("");
  } finally {
    workspace.dispose();
  }
});

test("motor reporters use the Hub OS duty-cycle and relative-position APIs", () => {
  ensureSpikeBlocksRegistered();
  const workspace = new Blockly.Workspace();
  try {
    pythonGenerator.init(workspace);
    const power = workspace.newBlock("spike_motor_power_value");
    power.setFieldValue("B", "PORT");
    const relativePosition = workspace.newBlock("spike_motor_relative_position");
    relativePosition.setFieldValue("C", "PORT");

    assert.match(pythonGenerator.blockToCode(power)[0], /spike_motor_power_value\(port\.B\)/);
    assert.match(
      pythonGenerator.blockToCode(relativePosition)[0],
      /spike_motor_relative_position_value\(port\.C\)/,
    );
    const code = pythonGenerator.finish("");
    assert.match(code, /motor\.get_duty_cycle\(port\) \/ 100/);
    assert.match(code, /motor\.relative_position\(port\)/);
  } finally {
    workspace.dispose();
  }
});

test("display operations route through the correlated browser host bridge", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_display_next_image",
            id: "next-image",
            next: {
              block: {
                type: "spike_display_show_mode",
                id: "display-mode",
                fields: { MODE: "fullscreen" },
              },
            },
          },
        },
      },
    ]),
  );

  assert.match(code, /spike_require_app\(display, "Display"\)\.next_image\(\)/);
  assert.match(code, /spike_require_app\(display, "Display"\)\.mode\(mode\)/);
  assert.match(code, /@@PYCOLLAB_HOST_BRIDGE@@/);
});

test("event hats generate independent transition-based workers", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_button",
        id: "button-event",
        fields: { BUTTON: "left", STATE: "pressed" },
        next: {
          block: {
            type: "spike_motor_stop",
            id: "stop-a",
            fields: { PORT: "A" },
          },
        },
      },
      {
        type: "spike_when_color_is",
        id: "color-event",
        fields: { PORT: "C", COLOR: "red" },
        next: {
          block: {
            type: "spike_motor_stop",
            id: "stop-b",
            fields: { PORT: "B" },
          },
        },
      },
    ]),
  );

  assert.match(code, /async def _spike_stack_event_0_poll\(\):/);
  assert.match(code, /async def _spike_stack_event_0\(\):/);
  assert.match(code, /async def _spike_stack_event_1_poll\(\):/);
  assert.match(code, /async def _spike_stack_event_1\(\):/);
  assert.match(code, /_spike_previous_value = bool\(button\.pressed\(button\.LEFT\)\)/);
  assert.match(code, /_spike_previous_value = bool\(color_sensor\.color\(port\.C\) == color\.RED\)/);
  assert.equal((code.match(/await runloop\.sleep_ms\(20\)/g) || []).length >= 2, true);
  assert.equal((code.match(/runloop\.run\(/g) || []).length, 1);
  assert.match(
    code,
    /runloop\.run\(\n  _spike_stack_event_0_poll\(\),\n  _spike_stack_event_0\(\),\n  _spike_stack_event_1_poll\(\),\n  _spike_stack_event_1\(\),\n\)/,
  );
  assert.doesNotMatch(code, /_spike_event_states|_spike_event_active/);
  assertPythonCompiles(code);
});

test("condition pollers queue transitions while their handler is awaiting", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    JSON.stringify({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: "spike_when_button",
            id: "button-event",
            fields: { BUTTON: "left", STATE: "pressed" },
            next: {
              block: {
                type: "math_change",
                id: "increment-count",
                fields: { VAR: { id: "count-id" } },
                inputs: {
                  DELTA: {
                    shadow: { type: "math_number", fields: { NUM: 1 } },
                  },
                },
                next: {
                  block: {
                    type: "spike_wait_seconds",
                    id: "handler-wait",
                    fields: { SECONDS: 0.1 },
                  },
                },
              },
            },
          },
          {
            type: "spike_when_started",
            id: "stopper",
            next: {
              block: {
                type: "spike_wait_seconds",
                id: "program-wait",
                fields: { SECONDS: 1 },
                next: { block: { type: "spike_stop", id: "stop-program" } },
              },
            },
          },
        ],
      },
      variables: [{ name: "count", id: "count-id" }],
    }),
  );

  assert.match(code, /async def _spike_stack_event_0_poll\(\):/);
  assert.match(code, /_spike_event_generations\["event:button-event"\] \+= 1/);
  assert.match(code, /async def _spike_stack_event_0\(\):[\s\S]*_spike_seen_generation/);
  assertPythonBehavior(
    code,
    "assert count == 2, count",
    String.raw`
_button_values = iter((False, True, False, True, False))
def _button_pressed(*args, **kwargs):
  return next(_button_values, False)
hub.button.pressed = _button_pressed
`,
  );
});

test("persistent event workers own lifetime without a duplicate actuator keepalive", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_button",
        id: "button-event",
        fields: { BUTTON: "left", STATE: "pressed" },
        next: {
          block: {
            type: "spike_motor_start_speed",
            id: "start-a",
            fields: { PORT: "A", SPEED: 60 },
          },
        },
      },
    ]),
  );

  assert.match(code, /async def _spike_stack_event_0\(\):/);
  assert.match(code, /while _spike_program_running:/);
  assert.match(code, /spike_motor_start_speed_value\(port\.A, 60\)/);
  assert.doesNotMatch(code, /async def _spike_actuator_keepalive/);
  assert.doesNotMatch(code, /_spike_actuator_keepalive\(\),/);
});

test("startup statements and trailing forever loops stay in one cooperative stack", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_motor_stop",
            id: "stop-once",
            fields: { PORT: "A" },
            next: {
              block: {
                type: "spike_forever",
                id: "forever",
                inputs: {
                  DO: {
                    block: {
                      type: "spike_motor_stop",
                      id: "stop-forever",
                      fields: { PORT: "B" },
                    },
                  },
                },
              },
            },
          },
        },
      },
    ]),
  );

  assert.match(code, /async def _spike_stack_started_0\(\):/);
  assert.equal((code.match(/while True:/g) || []).length, 1);
  assert.ok(code.indexOf("spike_motor_stop(port.A)") < code.indexOf("while True:"));
  assert.ok(code.indexOf("spike_motor_stop(port.B)") > code.indexOf("while True:"));
  assert.match(code, /await _spike_yield\(_spike_context\)/);
  assertPythonCompiles(code);
});

test("startup stacks are launched together by one variadic runloop call", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start-one",
        next: { block: { type: "spike_wait_seconds", id: "wait-one", fields: { SECONDS: 1 } } },
      },
      {
        type: "spike_when_started",
        id: "start-two",
        next: { block: { type: "spike_wait_seconds", id: "wait-two", fields: { SECONDS: 2 } } },
      },
    ]),
  );

  assert.match(code, /async def _spike_stack_started_0\(\):/);
  assert.match(code, /async def _spike_stack_started_1\(\):/);
  assert.match(code, /await spike_wait_for_seconds\(_spike_context, 1\)/);
  assert.match(code, /await spike_wait_for_seconds\(_spike_context, 2\)/);
  assert.equal((code.match(/runloop\.run\(/g) || []).length, 1);
  assert.match(
    code,
    /runloop\.run\(\n  _spike_stack_started_0\(\),\n  _spike_stack_started_1\(\),\n\)/,
  );
  assertPythonCompiles(code);
});

test("custom My Blocks inherit the requesting async stack context", () => {
  const spec = {
    procedureId: "my-block-say",
    parts: [
      { id: "label-say", kind: "label", text: "say" },
      { id: "arg-message", kind: "value", name: "message" },
    ],
  };
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_my_block_definition",
        id: "definition-say",
        extraState: spec,
        inputs: {
          "ARG_arg-message": {
            block: {
              type: "spike_my_block_argument",
              id: "argument-message",
              extraState: {
                id: "arg-message",
                kind: "value",
                name: "message",
                procedureId: "my-block-say",
              },
            },
          },
        },
        next: {
          block: {
            type: "spike_print",
            id: "print-message",
            inputs: {
              VALUE: {
                block: {
                  type: "spike_my_block_argument",
                  id: "body-message",
                  extraState: {
                    id: "arg-message",
                    kind: "value",
                    name: "message",
                    procedureId: "my-block-say",
                  },
                },
              },
            },
          },
        },
      },
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_my_block_call",
            id: "call-say",
            extraState: spec,
            inputs: {
              "ARG_arg-message": {
                shadow: { type: "text", fields: { TEXT: "hello" } },
              },
            },
          },
        },
      },
    ]),
  );

  assert.match(code, /async def say_blocksay\(_spike_context, message\):/);
  assert.match(code, /_spike_check\(_spike_context\)\n  print\(message\)\n  _spike_check\(_spike_context\)/);
  assert.match(code, /await say_blocksay\(_spike_context, ['"]hello['"]\)/);
  assertPythonCompiles(code);
});

test("custom My Blocks persist shared Blockly variable mutations", () => {
  const spec = {
    procedureId: "my-block-set-score",
    parts: [{ id: "label-set-score", kind: "label", text: "set score" }],
  };
  const code = generateSpikeCodeFromWorkspaceJson(
    JSON.stringify({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: "spike_my_block_definition",
            id: "definition-set-score",
            extraState: spec,
            next: {
              block: {
                type: "variables_set",
                id: "set-score",
                fields: { VAR: { id: "score-id" } },
                inputs: {
                  VALUE: {
                    shadow: { type: "math_number", fields: { NUM: 7 } },
                  },
                },
              },
            },
          },
          {
            type: "spike_when_started",
            id: "start",
            next: {
              block: {
                type: "spike_my_block_call",
                id: "call-set-score",
                extraState: spec,
              },
            },
          },
        ],
      },
      variables: [{ name: "score", id: "score-id" }],
    }),
  );

  assert.match(
    code,
    /async def set_score_setscore\(_spike_context\):\n  global [^\n]*score/,
  );
  assert.match(code, /await set_score_setscore\(_spike_context\)/);
  assertPythonBehavior(code, "assert score == 7, score");
});

test("stop other stacks cancels running generations without cancelling its requester", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_forever",
            id: "forever",
            inputs: {
              DO: {
                block: {
                  type: "spike_stop_other_stacks",
                  id: "stop-other",
                },
              },
            },
          },
        },
      },
    ]),
  );

  assert.match(code, /_spike_context = _spike_begin\("started:start"\)/);
  assert.match(code, /_spike_stop_other_stacks\(_spike_context\)/);
  assert.match(code, /if stack_id == context\["stack_id"\]:\n      continue/);
  assert.match(code, /if state\["running"\]:/);
  assert.match(code, /elif state\["startup"\] and state\["generation"\] == 0:/);
  assert.match(code, /state\["cancelled_through"\] = max\(state\["cancelled_through"\], 1\)/);
  assert.match(code, /await _spike_yield\(_spike_context\)/);
});

test("stopped programs check pending startup and awakened event workers before executing", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "stop-first",
        next: { block: { type: "spike_stop", id: "stop-all" } },
      },
      {
        type: "spike_when_started",
        id: "motor-second",
        next: {
          block: {
            type: "spike_motor_start",
            id: "motor-start",
            fields: { PORT: "A", DIRECTION: "clockwise" },
          },
        },
      },
      {
        type: "spike_when_button",
        id: "button-worker",
        fields: { BUTTON: "left", STATE: "pressed" },
        next: { block: { type: "spike_print", id: "event-print" } },
      },
    ]),
  );

  assert.match(
    code,
    /"started:motor-second": \{"generation": 0, "cancelled_through": 0, "running": False, "finished": False, "startup": True\}/,
  );
  assert.match(
    code,
    /async def _spike_stack_started_1\(\):[\s\S]*?_spike_context = _spike_begin\("started:motor-second"\)\n  try:\n    _spike_check\(_spike_context\)[\s\S]*?motor\.run\(/,
  );
  assert.match(
    code,
    /await runloop\.sleep_ms\(20\)\n    if not _spike_program_running:\n      break\n    _spike_current_value/,
  );
  assert.match(code, /if state\["startup"\] and cancellation_generation == 0:\n      cancellation_generation = 1/);
  assertPythonCompiles(code);
  assertPythonBehavior(
    code,
    'assert not any(event[0] == "run" for event in events), events',
  );
});

test("stop all physically interrupts tracked finite motor operations", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "finite-first",
        next: {
          block: {
            type: "spike_motor_run_for_seconds",
            id: "finite-motor",
            fields: { PORT: "A", SECONDS: 60, SPEED: 50 },
          },
        },
      },
      {
        type: "spike_when_started",
        id: "stop-second",
        next: {
          block: {
            type: "spike_wait_seconds",
            id: "brief-wait",
            fields: { SECONDS: 0.01 },
            next: { block: { type: "spike_stop", id: "stop-finite" } },
          },
        },
      },
    ]),
  );

  assert.match(
    code,
    /await _spike_motor_await\(_spike_context, \(port\.A,\), motor\.run_for_time\(/,
  );
  assert.match(
    code,
    /async def _spike_motor_await[\s\S]*spike_mark_motors_active\(\*ports\)[\s\S]*finally:\n    spike_mark_motors_stopped\(\*ports\)/,
  );
  assertPythonBehavior(
    code,
    'assert ("finite-start", "A") in events and ("stop", "A") in events, events',
  );
});

test("async lowering preserves helper-like text inside user strings", () => {
  const literal = "runloop.run(_spike_run(spike_wait_for_seconds(spike_light_write(";
  const code = generateSpikeCodeFromWorkspaceJson(
    startedProgram({
      type: "spike_print",
      id: "print-helper-text",
      inputs: {
        VALUE: {
          shadow: { type: "text", fields: { TEXT: literal } },
        },
      },
    }),
  );

  assert.ok(code.includes(`print('${literal}')`));
  assert.doesNotMatch(
    code,
    /print\(["'][^"']*await _spike_await\(_spike_context/,
  );
  assertPythonCompiles(code);
});

test("async stacks declare Blockly variables and SPIKE settings as shared globals", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    JSON.stringify({
      blocks: {
        languageVersion: 0,
        blocks: [
          {
            type: "spike_when_started",
            id: "variable-start",
            next: {
              block: {
                type: "spike_print",
                id: "print-score",
                inputs: {
                  VALUE: {
                    block: {
                      type: "variables_get",
                      id: "get-score",
                      fields: { VAR: { id: "score-id" } },
                    },
                  },
                },
                next: {
                  block: {
                    type: "variables_set",
                    id: "set-score",
                    fields: { VAR: { id: "score-id" } },
                    inputs: {
                      VALUE: {
                        shadow: { type: "math_number", fields: { NUM: 1 } },
                      },
                    },
                    next: {
                      block: {
                        type: "spike_motor_start",
                        id: "start-motor",
                        fields: { PORT: "A", DIRECTION: "clockwise" },
                        next: {
                          block: {
                            type: "spike_motor_set_speed",
                            id: "set-motor-speed",
                            fields: { PORT: "A", SPEED: 60 },
                            next: {
                              block: {
                                type: "spike_motor_stop",
                                id: "stop-motor",
                                fields: { PORT: "A" },
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        ],
      },
      variables: [{ name: "score", id: "score-id" }],
    }),
  );

  assert.match(
    code,
    /async def _spike_stack_started_0\(\):\n  global [^\n]*_spike_motor_speed_A[^\n]*score|async def _spike_stack_started_0\(\):\n  global [^\n]*score[^\n]*_spike_motor_speed_A/,
  );
  assert.match(code, /print\(score\)[\s\S]*score = 1[\s\S]*motor\.run\([^\n]*_spike_motor_speed_A[\s\S]*_spike_motor_speed_A = 600/);
  assertPythonCompiles(code);
  assertPythonBehavior(
    code,
    'assert score == 1 and _spike_motor_speed_A == 600, (score, _spike_motor_speed_A)',
  );
});

test("broadcast-and-wait tracks exact receiver generations instead of sleeping a fixed delay", () => {
  const code = generateSpikeCodeFromWorkspaceJson(
    workspaceWith([
      {
        type: "spike_when_started",
        id: "start",
        next: {
          block: {
            type: "spike_broadcast_wait",
            id: "broadcast-wait",
            fields: { MESSAGE: "message1" },
          },
        },
      },
      {
        type: "spike_when_receive",
        id: "receiver-one",
        fields: { MESSAGE: "message1" },
        next: { block: { type: "spike_wait_seconds", id: "receiver-wait", fields: { SECONDS: 1 } } },
      },
      {
        type: "spike_when_receive",
        id: "receiver-two",
        fields: { MESSAGE: "message1" },
        next: { block: { type: "spike_print", id: "receiver-print" } },
      },
    ]),
  );

  assert.match(
    code,
    /await spike_broadcast_and_wait\(_spike_context, "message1", \["event:receiver-one","event:receiver-two"\]\)/,
  );
  assert.match(code, /waiter_key = \(key, generation\)/);
  assert.match(code, /pending = set\(\)[\s\S]*and not state\["running"\][\s\S]*pending\.add\(receiver_id\)/);
  assert.match(code, /spike_broadcast_ack\("message1", _spike_seen_generation, "event:receiver-one"\)/);
  assert.match(code, /spike_broadcast_ack\("message1", _spike_seen_generation, "event:receiver-two"\)/);
  assert.doesNotMatch(code, /spike_wait_for_seconds\([^\n]*0\.1\)/);
  assertPythonCompiles(code);
});

test("computer-side SPIKE app extensions are not offered as working hub extensions", () => {
  assert.deepEqual(
    SPIKE_EXTENSION_PACKS.map((pack) => pack.id),
    ["more-motors", "more-movement", "more-sensors"],
  );
});

test("every SPIKE dropdown option has a visible picker label", () => {
  ensureSpikeBlocksRegistered();
  const blockTypes = Object.keys(Blockly.Blocks)
    .filter((type) => type.startsWith("spike_"))
    .sort();

  for (const type of blockTypes) {
    const workspace = new Blockly.Workspace();
    try {
      const block = workspace.newBlock(type);
      for (const input of block.inputList) {
        for (const field of input.fieldRow) {
          if (!(field instanceof Blockly.FieldDropdown)) continue;
          for (const [label] of field.getOptions(false)) {
            const visibleLabel =
              typeof label === "string"
                ? label.trim()
                : String(label?.alt || label?.src || "").trim();
            assert.ok(visibleLabel, `${type}.${field.name || "dropdown"} has a blank picker label`);
          }
        }
      }
    } finally {
      workspace.dispose();
    }
  }
});
