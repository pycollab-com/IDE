import { normalizeLiveControlConfig } from "./pybricksLiveControl.js";

export const SPIKE_LIVE_CONTROL_ENTRY_FILE = "__pycollab_drive__.py";
export const SPIKE_LIVE_CONTROL_SOURCE_MARKER = "# pycollab:spike-live-control-v1";

const NAMED_LIGHT_COLORS = new Set([
  "red",
  "orange",
  "yellow",
  "green",
  "cyan",
  "blue",
  "magenta",
  "white",
]);

function indentPython(source) {
  const normalized = String(source || "").replace(/\r\n/g, "\n").trim();
  if (!normalized) return "    pass";
  return normalized
    .split("\n")
    .map((line) => `    ${line}`)
    .join("\n");
}

export function isSpikeLiveControlSource(source) {
  return String(source || "").includes(SPIKE_LIVE_CONTROL_SOURCE_MARKER);
}

export function isSupportedSpikeHubAction(command) {
  const parts = String(command ?? "").trim().split(/\s+/).filter(Boolean);
  if (!parts.length) return true;

  if (parts[0] === "light") {
    if (parts[1] === "off") return true;
    if (parts[1] === "blink") return NAMED_LIGHT_COLORS.has(parts[2]);
    return NAMED_LIGHT_COLORS.has(parts[1]);
  }
  if (parts[0] === "motor") {
    return /^[A-F]$/.test(parts[1] || "") && ["run", "stop", "brake", "hold", "zero", "angle"].includes(parts[2]);
  }
  if (parts[0] === "display") {
    if (parts[1] === "off") return true;
    if (parts[1] === "draw") return /^[0-9]{25}$/.test(parts[2] || "");
    return parts[1] === "scroll" && Boolean(parts[2]);
  }
  if (parts[0] === "beep") return true;
  if (parts[0] === "volume") return Number.isFinite(Number(parts[1]));
  if (parts[0] === "tune") return ["up", "down", "tada"].includes(parts[1]);
  if (parts[0] === "heading") return parts[1] === "reset";
  return false;
}

export function createSpikeLiveControlSource(rawConfig = {}) {
  const config = normalizeLiveControlConfig(rawConfig);
  const actions = config.customCode;
  const innerSpeed = Math.max(0, Math.round(config.speed * 0.28));
  const leftDirection = config.leftReversed ? -1 : 1;
  const rightDirection = config.rightReversed ? -1 : 1;

  return `${SPIKE_LIVE_CONTROL_SOURCE_MARKER}
import color, hub, motor, runloop, time
from hub import light, light_matrix, motion_sensor, port, sound

class LiveMotor:
    def __init__(self, target_port, direction, port_name):
        self.port = target_port
        self.direction = direction
        self.port_name = port_name
        self.available = self._detect()
        self.reported_missing = False

    def _detect(self):
        try:
            motor.relative_position(self.port)
            return True
        except OSError:
            return False

    def _missing(self):
        if not self.reported_missing:
            print("[drive] Motor on port " + self.port_name + " is unavailable. Check the cable or select a connected motor port.")
            self.reported_missing = True
        self.available = False

    def _execute(self, action):
        if not self.available:
            self._missing()
            return False
        try:
            action()
            return True
        except OSError:
            self._missing()
            return False

    def run(self, velocity):
        return self._execute(lambda: motor.run(self.port, int(velocity) * self.direction))

    def stop(self):
        return self._execute(lambda: motor.stop(self.port, stop=motor.COAST))

    def brake(self):
        return self._execute(lambda: motor.stop(self.port, stop=motor.BRAKE))

    def hold(self):
        return self._execute(lambda: motor.stop(self.port, stop=motor.HOLD))

left_motor = LiveMotor(port.${config.leftPort}, ${leftDirection}, "${config.leftPort}")
right_motor = LiveMotor(port.${config.rightPort}, ${rightDirection}, "${config.rightPort}")
speed = ${config.speed}
inner_speed = ${innerSpeed}

def move_forward():
${indentPython(actions.w)}

def turn_left():
${indentPython(actions.a)}

def move_backward():
${indentPython(actions.s)}

def turn_right():
${indentPython(actions.d)}

def stop_motors():
${indentPython(actions.stop)}

handlers = {
    "w": move_forward,
    "a": turn_left,
    "s": move_backward,
    "d": turn_right,
    "x": stop_motors,
}

command_queue = []
last_command_ms = 0
moving = False
scroll_cancelled = False
blink_color = None
blink_visible = False
blink_changed_ms = 0

light_colors = {
    "red": color.RED,
    "orange": color.ORANGE,
    "yellow": color.YELLOW,
    "green": color.GREEN,
    "cyan": getattr(color, "CYAN", color.TURQUOISE),
    "blue": color.BLUE,
    "magenta": color.MAGENTA,
    "white": color.WHITE,
}

def now_ms():
    try:
        return time.ticks_ms()
    except Exception:
        return int(time.time() * 1000)

def elapsed_ms(start):
    try:
        return time.ticks_diff(now_ms(), start)
    except Exception:
        return now_ms() - start

def decode_tunnel_data(data):
    try:
        return data.decode("utf-8")
    except Exception:
        try:
            return "".join(chr(value) for value in data)
        except Exception:
            return str(data)

def receive_tunnel_message(data):
    global scroll_cancelled
    text = decode_tunnel_data(data)
    if text.startswith("!"):
        scroll_cancelled = True
        if len(command_queue) >= 32:
            del command_queue[0]
        command_queue.append(text)
        return
    for command in text:
        if command not in handlers:
            continue
        if len(command_queue) >= 32:
            del command_queue[0]
        command_queue.append(command)

def set_status_light(value):
    light.color(light.POWER, value)

def tick_blink():
    global blink_visible, blink_changed_ms
    if blink_color is None or elapsed_ms(blink_changed_ms) < 400:
        return
    blink_visible = not blink_visible
    blink_changed_ms = now_ms()
    set_status_light(blink_color if blink_visible else color.BLACK)

def draw_matrix(pattern):
    for index in range(25):
        light_matrix.set_pixel(index % 5, index // 5, 100 if pattern[index] != "0" else 0)

async def scroll_matrix(encoded, delay, loop):
    global scroll_cancelled
    scroll_cancelled = False
    columns = [0, 0, 0, 0, 0] + [max(0, min(31, ord(value) - 48)) for value in encoded] + [0, 0, 0, 0, 0]
    while not scroll_cancelled:
        for start in range(len(columns) - 4):
            if scroll_cancelled:
                break
            for column in range(5):
                value = columns[start + column]
                for row in range(5):
                    light_matrix.set_pixel(column, row, 100 if value & (1 << row) else 0)
            await runloop.sleep_ms(delay)
        if not loop:
            break
    light_matrix.clear()

async def run_hub_action(line):
    global blink_color, blink_visible, blink_changed_ms
    parts = line.split()
    if not parts:
        return
    if parts[0] == "light":
        if len(parts) >= 2 and parts[1] == "off":
            blink_color = None
            set_status_light(color.BLACK)
        elif len(parts) >= 3 and parts[1] == "blink" and parts[2] in light_colors:
            blink_color = light_colors[parts[2]]
            blink_visible = True
            blink_changed_ms = now_ms()
            set_status_light(blink_color)
        elif len(parts) >= 2 and parts[1] in light_colors:
            blink_color = None
            set_status_light(light_colors[parts[1]])
        return
    if parts[0] == "motor" and len(parts) >= 3:
        target = getattr(port, parts[1], None)
        if target is None:
            return
        verb = parts[2]
        try:
            if verb == "run" and len(parts) >= 4:
                motor.run(target, int(parts[3]))
            elif verb == "stop":
                motor.stop(target, stop=motor.COAST)
            elif verb == "brake":
                motor.stop(target, stop=motor.BRAKE)
            elif verb == "hold":
                motor.stop(target, stop=motor.HOLD)
            elif verb == "zero":
                motor.reset_relative_position(target, 0)
            elif verb == "angle" and len(parts) >= 5:
                await motor.run_for_degrees(target, int(parts[4]), int(parts[3]), stop=motor.BRAKE)
        except OSError:
            print("[hub] No compatible motor is connected to port " + parts[1] + ".")
        return
    if parts[0] == "display" and len(parts) >= 2:
        if parts[1] == "off":
            light_matrix.clear()
        elif parts[1] == "draw" and len(parts) >= 3 and len(parts[2]) >= 25:
            draw_matrix(parts[2])
        elif parts[1] == "scroll" and len(parts) >= 3:
            delay = max(15, min(200, int(parts[3]))) if len(parts) >= 4 else 60
            loop = len(parts) >= 5 and parts[4] == "1"
            await scroll_matrix(parts[2], delay, loop)
        return
    if parts[0] == "beep":
        frequency = int(parts[1]) if len(parts) >= 2 else 440
        duration = int(parts[2]) if len(parts) >= 3 else 250
        await sound.beep(frequency, duration)
        return
    if parts[0] == "volume" and len(parts) >= 2:
        sound.volume(max(0, min(100, int(parts[1]))))
        return
    if parts[0] == "tune" and len(parts) >= 2:
        notes = {
            "up": ((523, 100), (659, 100), (784, 100), (1047, 200)),
            "down": ((1047, 100), (784, 100), (659, 100), (523, 200)),
            "tada": ((784, 100), (784, 100), (784, 100), (1047, 250)),
        }.get(parts[1], ())
        for frequency, duration in notes:
            await sound.beep(frequency, duration)
        return
    if parts[0] == "heading" and len(parts) >= 2 and parts[1] == "reset":
        motion_sensor.reset_yaw(0)

async def main():
    global last_command_ms, moving
    tunnel = hub.config["module_tunnel"]
    tunnel.callback(receive_tunnel_message)
    missing_ports = []
    if not left_motor.available:
        missing_ports.append(left_motor.port_name)
    if not right_motor.available:
        missing_ports.append(right_motor.port_name)
    if missing_ports:
        print("[drive] Drive mode needs two connected motors. Missing motor on port(s): " + ", ".join(missing_ports) + ". Select the actual motor ports and start again.")
        return
    stop_motors()
    print("[drive] WASD / arrow-key control ready")
    try:
        while True:
            if command_queue:
                command = command_queue.pop(0)
                if command.startswith("!"):
                    if moving:
                        stop_motors()
                        moving = False
                    await run_hub_action(command[1:])
                else:
                    handler = handlers.get(command)
                    if handler:
                        handler()
                        moving = command != "x"
                        last_command_ms = now_ms()
            elif moving and elapsed_ms(last_command_ms) > 350:
                stop_motors()
                moving = False
            tick_blink()
            await runloop.sleep_ms(10)
    finally:
        stop_motors()

runloop.run(main())
`;
}
