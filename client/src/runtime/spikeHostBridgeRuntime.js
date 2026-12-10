import {
  SPIKE_HOST_BRIDGE_REQUEST_PREFIX,
  SPIKE_HOST_BRIDGE_RESPONSE_PREFIX,
  SPIKE_HOST_BRIDGE_SOURCE_MARKER,
} from "./spikeHostBridge.js";

export function createSpikeHostBridgePythonRuntime() {
  return `${SPIKE_HOST_BRIDGE_SOURCE_MARKER}
import json as _spike_bridge_json
import time as _spike_bridge_time
import hub as _spike_bridge_hub

_spike_bridge_protocol = 1
_spike_bridge_next_id = 0
_spike_bridge_responses = {}

def _spike_bridge_decode(data):
  try:
    return data.decode("utf-8")
  except Exception:
    return "".join(chr(value) for value in data)

def _spike_bridge_receive(data):
  text = _spike_bridge_decode(data)
  if not text.startswith(${JSON.stringify(SPIKE_HOST_BRIDGE_RESPONSE_PREFIX)}):
    return
  try:
    response = _spike_bridge_json.loads(text[${SPIKE_HOST_BRIDGE_RESPONSE_PREFIX.length}:])
    if response.get("v") == _spike_bridge_protocol:
      _spike_bridge_responses[str(response.get("id"))] = response
  except Exception:
    pass

_spike_bridge_setup_error = None
try:
  _spike_bridge_tunnel = _spike_bridge_hub.config["module_tunnel"]
  _spike_bridge_tunnel.callback(_spike_bridge_receive)
except Exception as _spike_bridge_error:
  _spike_bridge_setup_error = str(_spike_bridge_error)
  _spike_bridge_tunnel = None

def spike_host_call(feature, action, *args):
  global _spike_bridge_next_id
  if _spike_bridge_tunnel is None:
    raise RuntimeError("The PyCollab browser host bridge is unavailable: " + str(_spike_bridge_setup_error or "module tunnel unavailable"))
  _spike_bridge_next_id += 1
  request_id = str(_spike_bridge_next_id)
  request = {
    "v": _spike_bridge_protocol,
    "id": request_id,
    "feature": str(feature),
    "action": str(action),
    "args": list(args),
  }
  print(${JSON.stringify(SPIKE_HOST_BRIDGE_REQUEST_PREFIX)} + _spike_bridge_json.dumps(request, separators=(",", ":")))
  started = _spike_bridge_time.ticks_ms()
  while request_id not in _spike_bridge_responses:
    if _spike_bridge_time.ticks_diff(_spike_bridge_time.ticks_ms(), started) > 10000:
      raise RuntimeError("The PyCollab browser host bridge did not respond to " + str(feature) + "." + str(action))
    _spike_bridge_time.sleep_ms(10)
  response = _spike_bridge_responses.pop(request_id)
  if not response.get("ok"):
    raise RuntimeError(str(response.get("error") or "Browser host-bridge request failed."))
  return response.get("result")

class _SpikeHostModule:
  def __init__(self, feature):
    self._feature = feature
  def __getattr__(self, action):
    if action.startswith("INSTRUMENT_"):
      return action
    return lambda *args: spike_host_call(self._feature, action, *args)

bargraph = _SpikeHostModule("bargraph")
display = _SpikeHostModule("display")
linegraph = _SpikeHostModule("linegraph")
music = _SpikeHostModule("music")
weather = _SpikeHostModule("weather")`;
}

export default createSpikeHostBridgePythonRuntime;
