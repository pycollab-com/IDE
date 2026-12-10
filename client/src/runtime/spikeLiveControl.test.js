import assert from "node:assert/strict";
import test from "node:test";

import {
  SPIKE_LIVE_CONTROL_SOURCE_MARKER,
  createSpikeLiveControlSource,
  isSpikeLiveControlSource,
  isSupportedSpikeHubAction,
} from "./spikeLiveControl.js";

test("SPIKE live control preserves the shared drive config and command contract", () => {
  const source = createSpikeLiveControlSource({
    leftPort: "C",
    rightPort: "F",
    leftReversed: true,
    rightReversed: false,
    speed: 750,
    turnMode: "arc",
  });

  assert.ok(source.startsWith(SPIKE_LIVE_CONTROL_SOURCE_MARKER));
  assert.match(source, /left_motor = LiveMotor\(port\.C, -1, "C"\)/);
  assert.match(source, /right_motor = LiveMotor\(port\.F, 1, "F"\)/);
  assert.match(source, /speed = 750/);
  assert.match(source, /inner_speed = 210/);
  assert.match(source, /"module_tunnel"/);
  assert.match(source, /tunnel\.callback\(receive_tunnel_message\)/);
  assert.match(source, /elapsed_ms\(last_command_ms\) > 350/);
  assert.match(source, /"x": stop_motors/);
  assert.match(source, /motor\.relative_position\(self\.port\)/);
  assert.match(source, /Drive mode needs two connected motors/);
  assert.match(source, /except OSError:\n\s+print\("\[hub\] No compatible motor/);
  assert.equal(isSpikeLiveControlSource(source), true);
});

test("SPIKE live control keeps compatible custom motor snippets", () => {
  const source = createSpikeLiveControlSource({
    codeVersion: 1,
    customCode: {
      w: "left_motor.run(123)\nright_motor.run(456)",
      a: "left_motor.hold()\nright_motor.run(speed)",
      s: "left_motor.run(-speed)\nright_motor.run(-speed)",
      d: "left_motor.run(speed)\nright_motor.run(-speed)",
      stop: "left_motor.stop()\nright_motor.brake()",
    },
  });

  assert.match(source, /def move_forward\(\):\n    left_motor\.run\(123\)\n    right_motor\.run\(456\)/);
  assert.match(source, /def stop_motors\(\):\n    left_motor\.stop\(\)\n    right_motor\.brake\(\)/);
});

test("SPIKE hub actions advertise only commands implemented by the controller", () => {
  assert.equal(isSupportedSpikeHubAction("motor A run 500"), true);
  assert.equal(isSupportedSpikeHubAction("display draw 9000090000900009000090000"), true);
  assert.equal(isSupportedSpikeHubAction("display scroll 12345 60 1"), true);
  assert.equal(isSupportedSpikeHubAction("light blink red"), true);
  assert.equal(isSupportedSpikeHubAction("beep 440 250"), true);
  assert.equal(isSupportedSpikeHubAction("heading reset"), true);
  assert.equal(isSupportedSpikeHubAction("light hsv 180 100 100"), false);
  assert.equal(isSupportedSpikeHubAction("shutdown"), false);
});
