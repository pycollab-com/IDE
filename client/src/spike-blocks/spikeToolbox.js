import * as Blockly from "blockly";
import { Order, pythonGenerator } from "blockly/python";
import { createSpikeHostBridgePythonRuntime } from "../runtime/spikeHostBridgeRuntime.js";

const PORT_OPTIONS = [
  ["A", "A"],
  ["B", "B"],
  ["C", "C"],
  ["D", "D"],
  ["E", "E"],
  ["F", "F"],
];

const COLOR_OPTIONS = [
  ["azure", "azure"],
  ["blue", "blue"],
  ["cyan", "cyan"],
  ["green", "green"],
  ["orange", "orange"],
  ["pink", "pink"],
  ["purple", "purple"],
  ["red", "red"],
  ["white", "white"],
  ["yellow", "yellow"],
  ["off", "off"],
];

const MATRIX_IMAGE_OPTIONS = [
  ["Happy", "HAPPY"],
  ["Heart", "HEART"],
  ["Target", "TARGET"],
  ["Triangle", "TRIANGLE"],
  ["Duck", "DUCK"],
];

const DISPLAY_IMAGE_OPTIONS = [
  ["Beach", "beach"],
  ["Amusement Park", "amusementPark"],
  ["Bookshelf", "bookshelf"],
  ["Carnival", "carnival"],
  ["Cave", "cave"],
  ["Haunted House", "hauntedHouse"],
  ["Hub Blank", "hubBlank"],
  ["Hub Heart", "hubHeart"],
  ["Hub Heart Small", "hubHeartSmall"],
  ["Hub Smile", "hubSmile"],
  ["Moon", "moon"],
  ["Ocean", "ocean"],
  ["Park", "park"],
  ["Playground", "playground"],
  ["Polar Bear", "polarBear"],
  ["Robot 1", "robot1"],
  ["Robot 2", "robot2"],
  ["Robot 3", "robot3"],
  ["Robot 4", "robot4"],
  ["Robot 5", "robot5"],
];

const DISPLAY_MODE_OPTIONS = [
  ["Fullscreen", "fullscreen"],
  ["in window", "window"],
];

const LIGHT_ORIENTATION_OPTIONS = [
  ["upright", "upright"],
  ["left", "left"],
  ["right", "right"],
  ["upside down", "upside down"],
];

const AXIS_OPTIONS = [
  ["pitch", "pitch"],
  ["roll", "roll"],
  ["yaw", "yaw"],
];

const MOTION_AXIS_OPTIONS = [
  ["x", "x"],
  ["y", "y"],
  ["z", "z"],
];

const MOTOR_DIRECTION_OPTIONS = [
  ["clockwise", "clockwise"],
  ["counterclockwise", "counterclockwise"],
];

const MOTOR_POSITION_DIRECTION_OPTIONS = [
  ["shortest path", "shortest path"],
  ["clockwise", "clockwise"],
  ["counterclockwise", "counterclockwise"],
];

const MOVE_DIRECTION_OPTIONS = [
  ["forward", "forward"],
  ["backward", "backward"],
  ["left", "left"],
  ["right", "right"],
];

const MOVE_STEERING_OPTIONS = [
  ["right: 30", "30"],
  ["straight: 0", "0"],
  ["left: 30", "-30"],
  ["right: 60", "60"],
  ["left: 60", "-60"],
];

const MOVEMENT_MOTOR_PAIR_OPTIONS = [
  ["A+B", "A+B"],
  ["B+C", "B+C"],
  ["C+D", "C+D"],
  ["D+E", "D+E"],
  ["E+F", "E+F"],
];

const MOVEMENT_ROTATION_UNIT_OPTIONS = [
  ["cm", "cm"],
  ["in", "in"],
];

const MOTOR_VALUE_UNIT_OPTIONS = [
  ["rotations", "rotations"],
  ["degrees", "degrees"],
  ["seconds", "seconds"],
];

const DISTANCE_UNIT_OPTIONS = [
  ["cm", "cm"],
  ["in", "in"],
  ["rotations", "rotations"],
];

const NOTE_OPTIONS = [
  ["60", "60"],
  ["C4", "C4"],
  ["D4", "D4"],
  ["E4", "E4"],
  ["F4", "F4"],
  ["G4", "G4"],
  ["A4", "A4"],
  ["B4", "B4"],
  ["C5", "C5"],
];

const DRUM_OPTIONS = [
  ["(1) Snare Drum", "Snare"],
  ["(2) Bass Drum", "Bass"],
  ["(3) Side Stick", "SideStick"],
  ["(4) Crash Cymbal", "CrashCymbal"],
  ["(5) Open Hi-Hat", "OpenHiHat"],
  ["(6) Closed Hi-Hat", "ClosedHiHat"],
  ["(7) Tambourine", "Tambourine"],
  ["(8) Hand Clap", "HandClap"],
  ["(9) Claves", "Claves"],
  ["(10) Wood Block", "WoodBlock"],
  ["(11) Cowbell", "Cowbell"],
  ["(12) Triangle", "Triangle"],
  ["(13) Bongo", "Bongo"],
  ["(14) Conga", "Conga"],
  ["(15) Cabasa", "Cabasa"],
  ["(16) Guiro", "Guiro"],
  ["(17) Vibraslap", "Vibraslap"],
  ["(18) Cuica", "Cuica"],
];

const INSTRUMENT_OPTIONS = [
  ["(1) Piano", "Piano"],
  ["(2) Electric Piano", "ElectricPiano"],
  ["(3) Organ", "Organ"],
  ["(4) Guitar", "Guitar"],
  ["(5) Electric Guitar", "ElectricGuitar"],
  ["(6) Bass", "Bass"],
  ["(7) Pizzicato", "Pizzicato"],
  ["(8) Cello", "Cello"],
  ["(9) Trombone", "Trombone"],
  ["(10) Clarinet", "Clarinet"],
  ["(11) Saxophone", "Saxophone"],
  ["(12) Flute", "Flute"],
  ["(13) Wooden Flute", "WoodenFlute"],
  ["(14) Bassoon", "Bassoon"],
  ["(15) Choir", "Choir"],
  ["(16) Vibraphone", "Vibraphone"],
  ["(17) Music Box", "MusicBox"],
  ["(18) Steel Drum", "SteelDrum"],
  ["(19) Marimba", "Marimba"],
  ["(20) Synth Lead", "SynthLead"],
  ["(21) Synth Pad", "SynthPad"],
];

const COLOR_CHANNEL_OPTIONS = [
  ["red", "red"],
  ["green", "green"],
  ["blue", "blue"],
];

const SOUND_OPTIONS = [
  ["Cat Meow 1", "Cat Meow 1"],
  ["Dog Bark 1", "Dog Bark 1"],
  ["Laser 1", "Laser 1"],
  ["Magic Wand 1", "Magic Wand 1"],
  ["Collect 1", "Collect 1"],
];

const SOUND_EFFECT_OPTIONS = [
  ["pitch", "pitch"],
  ["pan", "pan"],
];

const SENSOR_COLOR_OPTIONS = [
  ["red", "red"],
  ["orange", "orange"],
  ["yellow", "yellow"],
  ["green", "green"],
  ["azure", "azure"],
  ["blue", "blue"],
  ["purple", "purple"],
  ["white", "white"],
];

const SENSOR_COMPARE_OPTIONS = [
  ["<", "<"],
  ["=", "="],
  [">", ">"],
];

const DISTANCE_COMPARE_OPTIONS = [
  ["closer than", "closer"],
  ["farther than", "farther"],
];

const FORCE_EVENT_OPTIONS = [
  ["pressed", "pressed"],
  ["released", "released"],
];

const TOGGLE_OPTIONS = [
  ["on", "on"],
  ["off", "off"],
];

const MOTOR_STOP_METHOD_OPTIONS = [
  ["brake", "brake"],
  ["coast", "coast"],
  ["hold position", "hold"],
];

const ACCELERATION_PROFILE_OPTIONS = [
  ["medium", "medium"],
  ["very slow", "verySlow"],
  ["slow", "slow"],
  ["fast", "fast"],
  ["very fast", "veryFast"],
  ["smooth", "smooth"],
  ["balanced", "balanced"],
];

const BUTTON_OPTIONS = [
  ["left", "left"],
  ["right", "right"],
];

const BUTTON_STATE_OPTIONS = [
  ["pressed", "pressed"],
  ["released", "released"],
];

const FACE_OPTIONS = [
  ["front", "front"],
  ["back", "back"],
  ["left", "left"],
  ["right", "right"],
  ["top", "top"],
  ["bottom", "bottom"],
];

const TILT_DIRECTION_OPTIONS = [
  ["up", "up"],
  ["down", "down"],
  ["left", "left"],
  ["right", "right"],
];

const GESTURE_OPTIONS = [
  ["shaken", "shake"],
  ["tapped", "tapped"],
  ["double-tapped", "double_tapped"],
  ["falling", "freefall"],
];

const CONDITION_SOURCE_OPTIONS = [
  ["condition", "condition"],
  ["timer", "timer"],
];

const MESSAGE_OPTIONS = [
  ["message1", "message1"],
  ["message2", "message2"],
  ["message3", "message3"],
];

const POWER_LIGHT_OPTIONS = [
  ["red", "red"],
  ["orange", "orange"],
  ["yellow", "yellow"],
  ["green", "green"],
  ["azure", "azure"],
  ["blue", "blue"],
  ["purple", "purple"],
  ["white", "white"],
  ["off", "off"],
];

const PORT_LIGHT_PATTERN_OPTIONS = [
  ["blink", "blink"],
  ["pulse", "pulse"],
  ["solid", "solid"],
];

const WEATHER_CONDITION_OPTIONS = [
  ["forecast", "condition"],
  ["temperature", "temperature"],
  ["humidity", "humidity"],
  ["precipitation", "precipitation"],
  ["pressure", "pressure"],
  ["wind speed", "windSpeed"],
  ["wind direction", "windDirection"],
];

const WEATHER_FORECAST_DAY_OPTIONS = [
  ["tomorrow", "tomorrow"],
  ["2 days away", "2"],
  ["3 days away", "3"],
];

const WEATHER_STATE_OPTIONS = [
  ["cloudy", "cloudy"],
  ["sunny", "sunny"],
  ["partly cloudy", "partlyCloudy"],
  ["raining", "raining"],
  ["snowing", "snowing"],
  ["foggy", "foggy"],
];

const GRAPH_COLOR_OPTIONS = [
  ["teal", "teal"],
  ["pink", "pink"],
  ["yellow", "yellow"],
  ["blue", "blue"],
];

const LINE_GRAPH_COLOR_OPTIONS = [
  ["line", "teal"],
  ["pink line", "pink"],
  ["yellow line", "yellow"],
  ["blue line", "blue"],
];

const BAR_GRAPH_COLOR_OPTIONS = [
  ["bar", "teal"],
  ["pink bar", "pink"],
  ["yellow bar", "yellow"],
  ["blue bar", "blue"],
];

const LINE_GRAPH_VALUE_OPTIONS = [
  ["min.", "min"],
  ["last", "last"],
  ["average", "average"],
  ["max", "max"],
];

const EXTENSION_PACKS = [
  {
    id: "more-motors",
    name: "More Motors",
    accent: "#1c8be7",
    description: "Make motors hold their position or run motors with unregulated power.",
    hook: "motors",
  },
  {
    id: "more-movement",
    name: "More Movement",
    accent: "#ef45bf",
    description: "Set the individual motor speed on a Driving Base or make it hold its position.",
    hook: "movement",
  },
  {
    id: "more-sensors",
    name: "More Sensors",
    accent: "#22c1ee",
    description: "This extension provides additional sensor data, such as acceleration and raw color readings.",
    hook: "sensors",
  },
];

export const DEFAULT_ENABLED_EXTENSION_IDS = [];
export const SPIKE_EXTENSION_PACKS = EXTENSION_PACKS;

export const STARTER_WORKSPACE = {
  blocks: {
    languageVersion: 0,
    blocks: [
      {
        type: "spike_when_started",
        id: "pycollab-spike-start",
        x: 96,
        y: 72,
        deletable: false,
      },
    ],
  },
  pycollabSpike: {
    extensions: DEFAULT_ENABLED_EXTENSION_IDS,
  },
};

export const STARTER_WORKSPACE_JSON = JSON.stringify(STARTER_WORKSPACE);

export const GENERATED_CODE_FALLBACK = `from hub import light_matrix

light_matrix.write("SPIKE ready")
`;

const CATEGORY_META = {
  motors: { id: "motors", name: "Motors", style: "spike_motors_category", accent: "#1c8be7" },
  movement: { id: "movement", name: "Movement", style: "spike_movement_category", accent: "#ef45bf" },
  light: { id: "light", name: "Light", style: "spike_light_category", accent: "#8b5cf6" },
  sound: { id: "sound", name: "Sound", style: "spike_sound_category", accent: "#b661f1" },
  events: { id: "events", name: "Events", style: "spike_events_category", accent: "#f7c414" },
  control: { id: "control", name: "Control", style: "spike_control_category", accent: "#ffb022" },
  sensors: { id: "sensors", name: "Sensors", style: "spike_sensor_category", accent: "#34c6f0" },
  operators: { id: "operators", name: "Operators", style: "spike_operator_category", accent: "#06b64b" },
  moreMotors: { id: "more-motors", name: "More Motors", style: "spike_more_motors_category", accent: "#1c8be7" },
  moreMovement: {
    id: "more-movement",
    name: "More Movement",
    style: "spike_more_movement_category",
    accent: "#ef45bf",
  },
  moreSensors: {
    id: "more-sensors",
    name: "More Sensors",
    style: "spike_more_sensors_category",
    accent: "#22c1ee",
  },
  music: { id: "music", name: "Music", style: "spike_music_category", accent: "#14b8a6" },
  display: { id: "display", name: "Display", style: "spike_display_category", accent: "#2cb5a8" },
  variables: { id: "variables", name: "Variables", style: "spike_variable_category", accent: "#ff8a2d" },
  myBlocks: { id: "my-blocks", name: "My Blocks", style: "spike_my_blocks_category", accent: "#ff5a63" },
  weather: { id: "weather", name: "Weather", style: "spike_weather_category", accent: "#14b8a6" },
  lineGraph: { id: "line-graph", name: "Line Graph", style: "spike_line_graph_category", accent: "#14b8a6" },
  barGraph: { id: "bar-graph", name: "Bar Graph", style: "spike_bar_graph_category", accent: "#14b8a6" },
};

const SPIKE_BLOCK_ICON_SIZE = 32;

const SPIKE_CREATE_VARIABLE_BUTTON = "SPIKE_CREATE_VARIABLE";
const SPIKE_CREATE_LIST_BUTTON = "SPIKE_CREATE_LIST";
const SPIKE_DELETE_VARIABLE_PREFIX = "SPIKE_DELETE_VARIABLE_";
const SPIKE_CREATE_BLOCK_BUTTON = "SPIKE_CREATE_BLOCK";
const SPIKE_TOOLBOX_CATEGORY_KIND = "spike_category";
const SPIKE_FLOW_CATEGORY_PREFIX = "SPIKE_FLOW_CATEGORY_";
const SPIKE_MY_BLOCK_DEFINITION = "spike_my_block_definition";
const SPIKE_MY_BLOCK_CALL = "spike_my_block_call";
const SPIKE_MY_BLOCK_ARGUMENT = "spike_my_block_argument";

function quote(value) {
  return JSON.stringify(String(value ?? ""));
}

function spikePort(value) {
  const normalized = String(value || "A").trim().toUpperCase();
  return `port.${PORT_OPTIONS.some(([, option]) => option === normalized) ? normalized : "A"}`;
}

function spikeMotorPairPorts(block) {
  const left = String(block.getFieldValue("LEFT_PORT") || "A").trim().toUpperCase();
  let right = String(block.getFieldValue("RIGHT_PORT") || "B").trim().toUpperCase();
  if (right === left) right = left === "A" ? "B" : "A";
  return [spikePort(left), spikePort(right)];
}

function spikeColor(value) {
  const colorName = String(value || "red").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const aliases = {
    OFF: "BLACK",
    CYAN: "TURQUOISE",
  };
  return `color.${aliases[colorName] || colorName || "RED"}`;
}

function spikeButton(value) {
  const buttonName = String(value || "left").trim().toUpperCase();
  if (buttonName === "RIGHT") return "button.RIGHT";
  if (buttonName === "CENTER") return "button.CENTER";
  return "button.LEFT";
}

function spikeLightMatrixImage(value) {
  const imageName = String(value || "HAPPY").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  return `light_matrix.IMAGE_${imageName || "HAPPY"}`;
}

function spikeLightOrientation(value) {
  const normalized = String(value || "upright").trim().toLowerCase();
  if (normalized === "left") return "orientation.LEFT";
  if (normalized === "right") return "orientation.RIGHT";
  if (normalized === "upside down") return "orientation.DOWN";
  return "orientation.UP";
}

function spikeMotionFace(value) {
  const faceName = String(value || "front").trim().toUpperCase();
  return `motion_sensor.${faceName || "FRONT"}`;
}

function spikeMotorDirection(value) {
  const normalized = String(value || "shortest path").trim().toLowerCase();
  if (normalized === "clockwise") return "motor.CLOCKWISE";
  if (normalized === "counterclockwise") return "motor.COUNTERCLOCKWISE";
  if (normalized === "longest path") return "motor.LONGEST_PATH";
  return "motor.SHORTEST_PATH";
}

function spikeStopMethod(value) {
  const normalized = String(value || "brake").trim().toLowerCase();
  if (normalized === "coast") return "motor.COAST";
  if (normalized === "hold") return "motor.HOLD";
  return "motor.BRAKE";
}

function spikeDisplayImage(value) {
  const imageName = String(value || "robot1")
    .replace(/([a-z])([A-Z])/g, "$1_$2")
    .replace(/[^a-zA-Z0-9]+/g, "_")
    .toUpperCase();
  const aliases = {
    HUB_BLANK: "HUB_1",
    HUB_HEART: "HUB_2",
    HUB_HEART_SMALL: "HUB_3",
    HUB_SMILE: "HUB_4",
  };
  return `display.IMAGE_${aliases[imageName] || imageName || "ROBOT_1"}`;
}

function stripGeneratorIndent(code, indentToken) {
  const indent = String(indentToken || "  ");
  const escapedIndent = indent.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return String(code || "").replace(new RegExp(`^${escapedIndent}`, "gm"), "");
}

function spikeIconDataUri(svg) {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const SPIKE_BLOCK_ICON_SRC = {
  motor: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="#fff"/><circle cx="14" cy="14" r="12" fill="none" stroke="#128ad9" stroke-width="2"/><circle cx="14" cy="7" r="3" fill="#128ad9"/><circle cx="14" cy="21" r="3" fill="#128ad9"/><circle cx="7" cy="14" r="3" fill="#128ad9"/><circle cx="21" cy="14" r="3" fill="#128ad9"/><circle cx="14" cy="14" r="2.5" fill="#128ad9"/></svg>',
  ),
  movement: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="13" fill="#fff"/><circle cx="14" cy="14" r="11" fill="none" stroke="#d60aa8" stroke-width="2"/><path d="M8 15c1 4 6 6 10 3" fill="none" stroke="#d60aa8" stroke-width="2.4" stroke-linecap="round"/><path d="M17 18l4 1-2 4" fill="none" stroke="#d60aa8" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/><circle cx="9" cy="9" r="2.4" fill="#d60aa8"/><circle cx="18" cy="9" r="2.4" fill="#d60aa8"/><circle cx="14" cy="14" r="2.4" fill="#d60aa8"/></svg>',
  ),
  light: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect x="5" y="5" width="18" height="18" rx="4" fill="#fff" stroke="#7d52ef" stroke-width="2"/><circle cx="10" cy="10" r="2" fill="#7d52ef"/><circle cx="14" cy="10" r="2" fill="#7d52ef"/><circle cx="18" cy="10" r="2" fill="#7d52ef"/><circle cx="12" cy="14" r="2" fill="#7d52ef"/><circle cx="16" cy="14" r="2" fill="#7d52ef"/><circle cx="14" cy="18" r="2" fill="#7d52ef"/></svg>',
  ),
  sound: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><path d="M5 17v-6h5l6-5v16l-6-5H5z" fill="#fff" stroke="#ad4ce8" stroke-width="2" stroke-linejoin="round"/><path d="M19 10c1.4 2.2 1.4 5.8 0 8M22 7c3 4.2 3 9.8 0 14" fill="none" stroke="#ad4ce8" stroke-width="2" stroke-linecap="round"/></svg>',
  ),
  events: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><path d="M5 7c0-2 1-3 3-3h12c2 0 3 1 3 3v14c0 2-1 3-3 3H8c-2 0-3-1-3-3V7z" fill="#f7c414"/><path d="M12 9l7 5-7 5V9z" fill="#fff"/></svg>',
  ),
  control: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><rect x="4" y="4" width="20" height="20" rx="6" fill="#ffb022"/><path d="M9 9h10M9 14h6M9 19h10" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/></svg>',
  ),
  sensors: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12" fill="#fff" stroke="#34c6f0" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#34c6f0"/><path d="M14 4v4M14 20v4M4 14h4M20 14h4" stroke="#34c6f0" stroke-width="2" stroke-linecap="round"/></svg>',
  ),
  operators: spikeIconDataUri(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 28 28"><circle cx="14" cy="14" r="12" fill="#06b64b"/><path d="M8 11h12M8 17h12" stroke="#fff" stroke-width="2.6" stroke-linecap="round"/></svg>',
  ),
};

function getSpikeBlockIconKey(type) {
  if (type.startsWith("spike_motor_pair_") || type.startsWith("spike_movement_")) return "movement";
  if (type.startsWith("spike_motor_")) return "motor";
  if (
    type.startsWith("spike_light_") ||
    type.startsWith("spike_status_light") ||
    type.startsWith("spike_power_button_light") ||
    type.startsWith("spike_port_light") ||
    type.startsWith("spike_display_")
  ) {
    return "light";
  }
  if (type.startsWith("spike_sound_") || type.startsWith("spike_speaker_") || type.startsWith("spike_start_beep") || type.startsWith("spike_music_")) return "sound";
  if (type.startsWith("spike_when_") || type.startsWith("spike_broadcast")) return "events";
  if (type.startsWith("spike_wait_") || type.startsWith("spike_print") || type.startsWith("spike_repeat") || type.startsWith("spike_forever") || type.startsWith("spike_if") || type.startsWith("spike_stop")) return "control";
  if (
    type.startsWith("spike_sensor_") ||
    type.startsWith("spike_color_") ||
    type.startsWith("spike_distance_") ||
    type.startsWith("spike_force_") ||
    type.startsWith("spike_motion_") ||
    type.startsWith("spike_timer") ||
    type.startsWith("spike_reset_timer") ||
    type.startsWith("spike_button_")
  ) {
    return "sensors";
  }
  return "";
}

function installSpikeBlockIcons() {
  Object.entries(Blockly.Blocks)
    .filter(([type]) => type.startsWith("spike_"))
    .forEach(([type, definition]) => {
      const iconKey = getSpikeBlockIconKey(type);
      const iconSrc = SPIKE_BLOCK_ICON_SRC[iconKey];
      if (!iconSrc || !definition?.init || definition.__pycollabSpikeIconWrapped) return;
      const baseInit = definition.init;
      definition.init = function initSpikeBlockWithIcon() {
        baseInit.call(this);
        const input = this.inputList?.[0];
        if (!input || input.fieldRow?.some((field) => field.name === "SPIKE_ICON")) return;
        input.insertFieldAt(
          0,
          new Blockly.FieldImage(iconSrc, SPIKE_BLOCK_ICON_SIZE, SPIKE_BLOCK_ICON_SIZE, `${iconKey} block`),
          "SPIKE_ICON",
        );
      };
      definition.__pycollabSpikeIconWrapped = true;
    });
}

function normalizePackIds(packIds) {
  const validIds = new Set(EXTENSION_PACKS.map((pack) => pack.id));
  if (!Array.isArray(packIds)) {
    return [...DEFAULT_ENABLED_EXTENSION_IDS];
  }
  return Array.from(new Set(packIds.filter((packId) => validIds.has(packId))));
}

function normalizeLegacySpikeBlockTree(block) {
  if (!block || typeof block !== "object") {
    return block;
  }

  if (block.type?.startsWith("spike_when_") && block.inputs?.DO?.block) {
    const migratedNext = normalizeLegacySpikeBlockTree(block.inputs.DO.block);
    if (!block.next?.block) {
      block.next = { block: migratedNext };
    }
    delete block.inputs.DO;
    if (!Object.keys(block.inputs).length) {
      delete block.inputs;
    }
  }

  if (block.inputs && typeof block.inputs === "object") {
    Object.values(block.inputs).forEach((input) => {
      if (input?.block) {
        input.block = normalizeLegacySpikeBlockTree(input.block);
      }
    });
  }

  if (block.next?.block) {
    block.next.block = normalizeLegacySpikeBlockTree(block.next.block);
  }

  return block;
}

function normalizeLegacySpikeWorkspace(workspace) {
  if (!workspace || typeof workspace !== "object") {
    return STARTER_WORKSPACE;
  }

  if (Array.isArray(workspace?.blocks?.blocks)) {
    workspace.blocks.blocks = workspace.blocks.blocks.map((block) => normalizeLegacySpikeBlockTree(block));
  }

  const baseMeta =
    workspace.pycollabSpike && typeof workspace.pycollabSpike === "object" ? workspace.pycollabSpike : {};

  workspace.pycollabSpike = {
    ...baseMeta,
    extensions: normalizePackIds(baseMeta.extensions),
  };

  return workspace;
}

function createCategoryCssConfig(slug) {
  return {
    container: `spike-toolbox-category spike-toolbox-category--${slug}`,
    row: `spike-toolbox-row spike-toolbox-row--${slug}`,
    rowcontentcontainer: "spike-toolbox-row-contents",
    icon: `spike-toolbox-icon spike-toolbox-icon--${slug}`,
    label: "spike-toolbox-label",
    selected: "spike-toolbox-row-selected",
  };
}

function getFlowCategoryCallbackKey(categoryId) {
  return `${SPIKE_FLOW_CATEGORY_PREFIX}${categoryId}`;
}

function createCategory(meta) {
  return {
    kind: SPIKE_TOOLBOX_CATEGORY_KIND,
    id: meta.id,
    name: meta.name,
    categorystyle: meta.style,
    cssconfig: createCategoryCssConfig(meta.id),
    custom: getFlowCategoryCallbackKey(meta.id),
  };
}

const EXTENSION_CATEGORY_REGISTRY = {
  "weather-manager": {
    meta: CATEGORY_META.weather,
    buildContents: buildWeatherContents,
  },
  "more-motors": {
    meta: CATEGORY_META.moreMotors,
    buildContents: buildMoreMotorContents,
  },
  "more-movement": {
    meta: CATEGORY_META.moreMovement,
    buildContents: buildMoreMovementContents,
  },
  "more-sensors": {
    meta: CATEGORY_META.moreSensors,
    buildContents: buildMoreSensorContents,
  },
  music: {
    meta: CATEGORY_META.music,
    buildContents: buildMusicContents,
  },
  "line-graph": {
    meta: CATEGORY_META.lineGraph,
    buildContents: buildLineGraphContents,
  },
  "bar-graph": {
    meta: CATEGORY_META.barGraph,
    buildContents: buildBarGraphContents,
  },
  display: {
    meta: CATEGORY_META.display,
    buildContents: buildDisplayContents,
  },
};

export function getExtensionCategoryId(packId) {
  return EXTENSION_CATEGORY_REGISTRY[packId]?.meta?.id || null;
}

function withCoreLightInputs(blockType, text = "GO") {
  return {
    kind: "block",
    type: blockType,
    inputs: {
      TEXT: {
        shadow: {
          type: "text",
          fields: { TEXT: text },
        },
      },
    },
  };
}

function withTextInput(blockType, inputName, text) {
  return {
    kind: "block",
    type: blockType,
    inputs: {
      [inputName]: {
        shadow: {
          type: "text",
          fields: { TEXT: text },
        },
      },
    },
  };
}

function withNumberInput(blockType, inputName, value, fields = {}) {
  return {
    kind: "block",
    type: blockType,
    fields,
    inputs: {
      [inputName]: {
        shadow: {
          type: "math_number",
          fields: { NUM: value },
        },
      },
    },
  };
}

function withNumberInputs(blockType, inputs, fields = {}) {
  return {
    kind: "block",
    type: blockType,
    fields,
    inputs: Object.fromEntries(
      Object.entries(inputs).map(([inputName, value]) => [
        inputName,
        {
          shadow: {
            type: "math_number",
            fields: { NUM: value },
          },
        },
      ]),
    ),
  };
}

function withTextInputs(blockType, inputs, fields = {}) {
  return {
    kind: "block",
    type: blockType,
    fields,
    inputs: Object.fromEntries(
      Object.entries(inputs).map(([inputName, text]) => [
        inputName,
        {
          shadow: {
            type: "text",
            fields: { TEXT: text },
          },
        },
      ]),
    ),
  };
}

function withSpikeCompare(operator) {
  return withNumberInputs("spike_operator_compare", { LEFT: 0, RIGHT: 100 }, { OPERATOR: operator });
}

function withSpikeTextLetterOf() {
  return {
    kind: "block",
    type: "spike_text_letter_of",
    inputs: {
      INDEX: {
        shadow: {
          type: "math_number",
          fields: { NUM: 1 },
        },
      },
      TEXT: {
        shadow: {
          type: "text",
          fields: { TEXT: "apple" },
        },
      },
    },
  };
}

function withPrintInput(text = "ready") {
  return {
    kind: "block",
    type: "spike_print",
    inputs: {
      VALUE: {
        shadow: {
          type: "text",
          fields: { TEXT: text },
        },
      },
    },
  };
}

function withBooleanInput(blockType, value = true) {
  return {
    kind: "block",
    type: blockType,
    inputs: {
      CONDITION: {
        shadow: {
          type: "logic_boolean",
          fields: { BOOL: value ? "TRUE" : "FALSE" },
        },
      },
    },
  };
}

function withNumberBetweenInputs() {
  return {
    kind: "block",
    type: "spike_number_between",
    inputs: {
      VALUE: {
        shadow: {
          type: "math_number",
          fields: { NUM: 0 },
        },
      },
      LOWER: {
        shadow: {
          type: "math_number",
          fields: { NUM: -10 },
        },
      },
      UPPER: {
        shadow: {
          type: "math_number",
          fields: { NUM: 10 },
        },
      },
    },
  };
}

function withTextContainsInputs() {
  return {
    kind: "block",
    type: "spike_text_contains",
    inputs: {
      TEXT: {
        shadow: {
          type: "text",
          fields: { TEXT: "apple" },
        },
      },
      SUBTEXT: {
        shadow: {
          type: "text",
          fields: { TEXT: "a" },
        },
      },
    },
  };
}

export function readEnabledExtensionsFromWorkspaceJson(workspaceJson) {
  try {
    const parsed = JSON.parse(workspaceJson || "");
    return normalizePackIds(parsed?.pycollabSpike?.extensions);
  } catch {
    return [...DEFAULT_ENABLED_EXTENSION_IDS];
  }
}

export function parseWorkspaceJson(workspaceJson) {
  try {
    const parsed = JSON.parse(workspaceJson || "");
    if (parsed && typeof parsed === "object") {
      return normalizeLegacySpikeWorkspace(parsed);
    }
  } catch {
    // Fall through to starter workspace.
  }
  return STARTER_WORKSPACE;
}

export function normalizeWorkspaceJson(workspaceJson) {
  const normalizedWorkspace = parseWorkspaceJson(workspaceJson);
  return JSON.stringify({
    ...normalizedWorkspace,
    pycollabSpike: {
      extensions: readEnabledExtensionsFromWorkspaceJson(workspaceJson),
    },
  });
}

export function serializeWorkspace(workspace, enabledExtensions) {
  const payload = Blockly.serialization.workspaces.save(workspace);
  payload.pycollabSpike = {
    extensions: normalizePackIds(enabledExtensions),
  };
  return JSON.stringify(payload);
}

const SPIKE_STACK_SHARED_GLOBALS = [
  "_spike_movement_default_speed",
  ...["A", "B", "C", "D", "E", "F"].map(
    (portName) => `_spike_motor_speed_${portName}`,
  ),
];

function getSpikeSharedStateNames(workspace, generator) {
  const variableNames = workspace
    .getVariableMap()
    .getAllVariables()
    .map((variable) => generator.getVariableName(variable.getId()));
  return [...new Set([...variableNames, ...SPIKE_STACK_SHARED_GLOBALS])].sort();
}

function formatPythonGlobalDeclaration(generator, excludedNames = []) {
  const excluded = new Set(excludedNames);
  const names = (generator.pycollabSharedStateNames_ || []).filter(
    (name) => !excluded.has(name),
  );
  return names.length > 0 ? `global ${names.join(", ")}` : "";
}

export function generateWorkspaceCode(workspace) {
  try {
    pythonGenerator.init(workspace);
    pythonGenerator.pycollabAsyncRuntime_ = true;
    pythonGenerator.pycollabHasContinuousActuatorStart_ = false;
    pythonGenerator.pycollabSharedStateNames_ = getSpikeSharedStateNames(
      workspace,
      pythonGenerator,
    );
    const topBlocks = workspace
      .getTopBlocks(true)
      .filter(
        (block) =>
          block.type?.startsWith("spike_when_") || block.type === SPIKE_MY_BLOCK_DEFINITION,
      );
    const definitionBlocks = topBlocks.filter(
      (block) => block.type === SPIKE_MY_BLOCK_DEFINITION,
    );
    const stackBlocks = topBlocks.filter(
      (block) => block.type !== SPIKE_MY_BLOCK_DEFINITION,
    );
    const stackDescriptors = stackBlocks.map((block, index) => {
      const isStarted = block.type === "spike_when_started";
      const stackId = `${isStarted ? "started" : "event"}:${block.id || index}`;
      return {
        block,
        functionName: `_spike_stack_${isStarted ? "started" : "event"}_${index}`,
        isMessage: block.type === "spike_when_receive",
        isStarted,
        message: block.type === "spike_when_receive"
          ? String(block.getFieldValue("MESSAGE") || "message1")
          : null,
        stackId,
      };
    });
    const broadcastReceivers = new Map();
    for (const descriptor of stackDescriptors) {
      if (!descriptor.isMessage) continue;
      const receivers = broadcastReceivers.get(descriptor.message) || [];
      receivers.push(descriptor.stackId);
      broadcastReceivers.set(descriptor.message, receivers);
    }
    pythonGenerator.pycollabBroadcastReceivers_ = broadcastReceivers;

    for (const block of definitionBlocks) {
      pythonGenerator.blockToCode(block);
    }

    const generatedStacks = [];
    for (const descriptor of stackDescriptors) {
      const firstStatement = descriptor.block.getNextBlock?.();
      let bodyCode = pythonGenerator.PASS;
      if (firstStatement) {
        const generated = pythonGenerator.blockToCode(firstStatement);
        bodyCode = Array.isArray(generated) ? generated[0] : generated;
      }
      descriptor.bodyCode = lowerSpikeStackCodeToAsync(bodyCode || pythonGenerator.PASS);
      descriptor.condition = descriptor.isStarted
        ? ""
        : spikeEventCondition(descriptor.block, pythonGenerator);
      if (descriptor.isStarted || descriptor.condition) {
        generatedStacks.push(descriptor);
      }
    }

    if (generatedStacks.length > 0) {
      ensureSpikeCooperativeRuntimeSetup(pythonGenerator);
    }

    const indent = pythonGenerator.INDENT;
    const codeParts = [];
    if (generatedStacks.length > 0) {
      codeParts.push(
        "_spike_program_running = True",
        `_spike_stack_states = ${formatSpikeStackStateMap(generatedStacks)}`,
      );
      const conditionStacks = generatedStacks.filter(
        (descriptor) => !descriptor.isStarted && !descriptor.isMessage,
      );
      if (conditionStacks.length > 0) {
        codeParts.push(
          `_spike_event_generations = ${formatSpikeEventGenerationMap(conditionStacks)}`,
        );
      }
    }

    for (const descriptor of generatedStacks) {
      const stackId = JSON.stringify(descriptor.stackId);
      const globalDeclaration = formatPythonGlobalDeclaration(pythonGenerator);
      const body = indentGeneratorCode(descriptor.bodyCode, indent.repeat(2));
      if (descriptor.isStarted) {
        codeParts.push([
          `async def ${descriptor.functionName}():`,
          `${indent}${globalDeclaration}`,
          `${indent}_spike_context = _spike_begin(${stackId})`,
          `${indent}try:`,
          `${indent.repeat(2)}_spike_check(_spike_context)`,
          body,
          `${indent}except _SpikeStopStack:`,
          `${indent.repeat(2)}pass`,
          `${indent}finally:`,
          `${indent.repeat(2)}_spike_finish(_spike_context)`,
        ].join("\n"));
        continue;
      }

      if (descriptor.isMessage) {
        const message = JSON.stringify(descriptor.message);
        codeParts.push([
          `async def ${descriptor.functionName}():`,
          `${indent}${globalDeclaration}`,
          `${indent}_spike_seen_generation = 0`,
          `${indent}while _spike_program_running:`,
          `${indent.repeat(2)}_spike_current_generation = spike_received_count(${message})`,
          `${indent.repeat(2)}while _spike_seen_generation < _spike_current_generation and _spike_program_running:`,
          `${indent.repeat(3)}_spike_seen_generation += 1`,
          `${indent.repeat(3)}_spike_context = _spike_begin(${stackId})`,
          `${indent.repeat(3)}try:`,
          `${indent.repeat(4)}_spike_check(_spike_context)`,
          indentGeneratorCode(descriptor.bodyCode, indent.repeat(4)),
          `${indent.repeat(3)}except _SpikeStopStack:`,
          `${indent.repeat(4)}pass`,
          `${indent.repeat(3)}finally:`,
          `${indent.repeat(4)}spike_broadcast_ack(${message}, _spike_seen_generation, ${stackId})`,
          `${indent.repeat(4)}_spike_finish(_spike_context)`,
          `${indent.repeat(2)}await runloop.sleep_ms(20)`,
        ].join("\n"));
        continue;
      }

      codeParts.push([
        `async def ${descriptor.functionName}_poll():`,
        `${indent}${globalDeclaration}`,
        `${indent}_spike_previous_value = bool(${descriptor.condition})`,
        `${indent}while _spike_program_running:`,
        `${indent.repeat(2)}await runloop.sleep_ms(20)`,
        `${indent.repeat(2)}if not _spike_program_running:`,
        `${indent.repeat(3)}break`,
        `${indent.repeat(2)}_spike_current_value = bool(${descriptor.condition})`,
        `${indent.repeat(2)}if _spike_current_value and not _spike_previous_value:`,
        `${indent.repeat(3)}_spike_event_generations[${stackId}] += 1`,
        `${indent.repeat(2)}_spike_previous_value = _spike_current_value`,
      ].join("\n"));
      codeParts.push([
        `async def ${descriptor.functionName}():`,
        `${indent}${globalDeclaration}`,
        `${indent}_spike_seen_generation = 0`,
        `${indent}while _spike_program_running:`,
        `${indent.repeat(2)}_spike_current_generation = _spike_event_generations[${stackId}]`,
        `${indent.repeat(2)}while _spike_seen_generation < _spike_current_generation and _spike_program_running:`,
        `${indent.repeat(3)}_spike_seen_generation += 1`,
        `${indent.repeat(3)}_spike_context = _spike_begin(${stackId})`,
        `${indent.repeat(3)}try:`,
        `${indent.repeat(4)}_spike_check(_spike_context)`,
        indentGeneratorCode(descriptor.bodyCode, indent.repeat(4)),
        `${indent.repeat(3)}except _SpikeStopStack:`,
        `${indent.repeat(4)}pass`,
        `${indent.repeat(3)}finally:`,
        `${indent.repeat(4)}_spike_finish(_spike_context)`,
        `${indent.repeat(2)}await runloop.sleep_ms(20)`,
      ].join("\n"));
    }

    const startedStacks = generatedStacks.filter((descriptor) => descriptor.isStarted);
    const needsActuatorKeepalive =
      pythonGenerator.pycollabHasContinuousActuatorStart_
      && startedStacks.length > 0;
    if (needsActuatorKeepalive) {
      const completionCondition = startedStacks
        .map(
          (descriptor) => `_spike_stack_states[${JSON.stringify(descriptor.stackId)}]["finished"]`,
        )
        .join(" and ");
      codeParts.push([
        "async def _spike_actuator_keepalive():",
        `${indent}while _spike_program_running and not (${completionCondition}):`,
        `${indent.repeat(2)}await runloop.sleep_ms(20)`,
        `${indent}while _spike_program_running and _spike_active_motor_ports:`,
        `${indent.repeat(2)}await runloop.sleep_ms(20)`,
      ].join("\n"));
    }

    if (generatedStacks.length > 0) {
      const awaitables = generatedStacks.flatMap((descriptor) =>
        descriptor.isStarted || descriptor.isMessage
          ? [`${descriptor.functionName}()`]
          : [`${descriptor.functionName}_poll()`, `${descriptor.functionName}()`],
      );
      if (needsActuatorKeepalive) {
        awaitables.push("_spike_actuator_keepalive()");
      }
      codeParts.push([
        "runloop.run(",
        ...awaitables.map((awaitable) => `${indent}${awaitable},`),
        ")",
      ].join("\n"));
    }

    const code = codeParts.filter(Boolean).join("\n\n");
    const finishedCode = pythonGenerator.finish(code).trimEnd();
    return finishedCode ? `${finishedCode}\n` : GENERATED_CODE_FALLBACK;
  } catch (error) {
    const detail = error instanceof Error && error.message ? error.message : "unknown generator error";
    return `raise RuntimeError(${JSON.stringify(`SPIKE code generation failed: ${detail}`)})\n`;
  } finally {
    pythonGenerator.pycollabAsyncRuntime_ = false;
    pythonGenerator.pycollabBroadcastReceivers_ = null;
    pythonGenerator.pycollabSharedStateNames_ = null;
  }
}

function formatSpikeStackStateMap(stackDescriptors) {
  const entries = stackDescriptors.map(
    (descriptor) =>
      `${JSON.stringify(descriptor.stackId)}: {"generation": 0, "cancelled_through": 0, "running": False, "finished": False, "startup": ${descriptor.isStarted ? "True" : "False"}}`,
  );
  return `{${entries.join(", ")}}`;
}

function formatSpikeEventGenerationMap(stackDescriptors) {
  const entries = stackDescriptors.map(
    (descriptor) => `${JSON.stringify(descriptor.stackId)}: 0`,
  );
  return `{${entries.join(", ")}}`;
}

function transformPythonExecutableCode(code, transform) {
  const source = String(code || "");
  let output = "";
  let executableStart = 0;
  let index = 0;

  const appendExecutable = (end) => {
    output += transform(source.slice(executableStart, end));
  };

  while (index < source.length) {
    const char = source[index];
    if (char === "#") {
      appendExecutable(index);
      const newline = source.indexOf("\n", index);
      const end = newline === -1 ? source.length : newline;
      output += source.slice(index, end);
      index = end;
      executableStart = index;
      continue;
    }
    if (char !== "'" && char !== '"') {
      index += 1;
      continue;
    }

    appendExecutable(index);
    const quote = char;
    const triple = source.slice(index, index + 3) === quote.repeat(3);
    const literalStart = index;
    index += triple ? 3 : 1;
    while (index < source.length) {
      if (source[index] === "\\") {
        index = Math.min(source.length, index + 2);
        continue;
      }
      if (triple && source.slice(index, index + 3) === quote.repeat(3)) {
        index += 3;
        break;
      }
      if (!triple && source[index] === quote) {
        index += 1;
        break;
      }
      index += 1;
    }
    output += source.slice(literalStart, index);
    executableStart = index;
  }

  appendExecutable(source.length);
  return output;
}

function lowerSpikeStackCodeToAsync(code) {
  return transformPythonExecutableCode(code, (executableCode) => {
    let lowered = executableCode;
    lowered = lowered.replace(/\b_spike_run\(/g, "await _spike_await(_spike_context, ");
    lowered = lowered.replace(/\brunloop\.run\(/g, "await _spike_await(_spike_context, ");
    lowered = lowered.replace(
      /\bspike_wait_for_seconds\(/g,
      "await spike_wait_for_seconds(_spike_context, ",
    );
    for (const helperName of [
      "spike_motor_go_to_relative_position",
      "spike_motor_run_for_value",
      "spike_move_distance_at_speed",
      "spike_move_steering_distance_at_speed",
      "spike_light_write",
      "spike_display_show_text",
      "spike_display_show_image",
      "spike_music_play_drum_value",
      "spike_music_rest_value",
    ]) {
      lowered = lowered.replace(
        new RegExp(`\\b${helperName}\\(`, "g"),
        `await ${helperName}(_spike_context, `,
      );
    }
    return lowered;
  });
}

function indentGeneratorCode(code, indent) {
  const normalized = String(code || "").replace(/\s+$/, "") || "pass";
  return normalized
    .split("\n")
    .map((line) => `${indent}${line}`)
    .join("\n");
}

function spikeEventCondition(block, generator) {
  switch (block.type) {
    case "spike_when_color_is":
      return `color_sensor.color(${spikePort(block.getFieldValue("PORT"))}) == ${spikeColor(block.getFieldValue("COLOR"))}`;
    case "spike_when_force_sensor":
      return block.getFieldValue("STATE") === "released"
        ? `not force_sensor.pressed(${spikePort(block.getFieldValue("PORT"))})`
        : `force_sensor.pressed(${spikePort(block.getFieldValue("PORT"))})`;
    case "spike_when_distance_sensor": {
      const compare = block.getFieldValue("COMPARE") === "farther" ? ">" : "<";
      return `(distance_sensor.distance(${spikePort(block.getFieldValue("PORT"))}) / 10) ${compare} ${getNumberField(block, "DISTANCE", 8)}`;
    }
    case "spike_when_tilted":
      return `spike_motion_is_tilted(${quote(block.getFieldValue("DIRECTION"))})`;
    case "spike_when_face_up":
      return `motion_sensor.up_face() == ${spikeMotionFace(block.getFieldValue("FACE"))}`;
    case "spike_when_shaken":
      return "motion_sensor.gesture() == motion_sensor.SHAKEN";
    case "spike_when_button":
      return block.getFieldValue("STATE") === "released"
        ? `not button.pressed(${spikeButton(block.getFieldValue("BUTTON"))})`
        : `button.pressed(${spikeButton(block.getFieldValue("BUTTON"))})`;
    case "spike_when_timer_greater":
      return `(timer.now() / 1000) > ${getNumberField(block, "SECONDS", 10)}`;
    case "spike_when_condition":
      return getValueCode(generator, block, "CONDITION", "False");
    case "spike_when_receive":
      return `spike_received_count(${quote(block.getFieldValue("MESSAGE"))})`;
    default:
      return "";
  }
}

export function generateSpikeCodeFromWorkspaceJson(workspaceJson) {
  ensureSpikeBlocksRegistered();
  const workspace = new Blockly.Workspace();
  try {
    Blockly.serialization.workspaces.load(parseWorkspaceJson(workspaceJson), workspace);
    return generateWorkspaceCode(workspace);
  } finally {
    workspace.dispose();
  }
}

function buildMovementContents() {
  return [
    { kind: "block", type: "spike_move_for_rotations" },
    { kind: "block", type: "spike_start_moving" },
    { kind: "block", type: "spike_move_steering_for_rotations" },
    { kind: "block", type: "spike_start_moving_steering" },
    { kind: "block", type: "spike_stop_moving" },
    { kind: "block", type: "spike_set_move_speed" },
    { kind: "block", type: "spike_set_movement_motors" },
    { kind: "block", type: "spike_set_motor_rotation_scale" },
  ];
}

function buildMoreMovementContents() {
  return [
    { kind: "block", type: "spike_movement_start_dual_speed" },
    { kind: "block", type: "spike_movement_set_stop_method" },
  ];
}

function buildLegacyMoreMovementContents() {
  return [
    { kind: "block", type: "spike_movement_set_acceleration_time" },
    { kind: "block", type: "spike_movement_set_deceleration_time" },
    { kind: "block", type: "spike_movement_set_max_power" },
    { kind: "block", type: "spike_movement_move_distance_at_speed" },
    { kind: "block", type: "spike_movement_start_dual_speed" },
    { kind: "block", type: "spike_movement_start_dual_power" },
    { kind: "block", type: "spike_movement_start_steer_speed" },
    { kind: "block", type: "spike_movement_start_steer_power" },
    { kind: "block", type: "spike_movement_steer_distance_speed" },
    { kind: "block", type: "spike_movement_set_stop_method" },
    { kind: "block", type: "spike_movement_was_interrupted" },
  ];
}

function buildMotorContents() {
  return [
    { kind: "block", type: "spike_motor_run_for_rotations" },
    { kind: "block", type: "spike_motor_run_to_position" },
    { kind: "block", type: "spike_motor_start" },
    { kind: "block", type: "spike_motor_stop" },
    { kind: "block", type: "spike_motor_set_speed" },
    { kind: "block", type: "spike_motor_position" },
    { kind: "block", type: "spike_motor_speed_value" },
  ];
}

function buildMoreMotorContents() {
  return [
    { kind: "block", type: "spike_motor_go_to_relative_position" },
    { kind: "block", type: "spike_motor_set_relative_position" },
    { kind: "block", type: "spike_motor_relative_position" },
    { kind: "block", type: "spike_motor_start_power" },
    { kind: "block", type: "spike_motor_power_value" },
    { kind: "block", type: "spike_motor_set_stop_method" },
  ];
}

function buildLightContents() {
  return [
    { kind: "block", type: "spike_light_matrix_on_for_seconds" },
    { kind: "block", type: "spike_light_matrix_show_image" },
    withCoreLightInputs("spike_light_matrix_write", "Hello"),
    { kind: "block", type: "spike_light_matrix_off" },
    { kind: "block", type: "spike_light_matrix_set_brightness" },
    { kind: "block", type: "spike_light_matrix_set_pixel" },
    { kind: "block", type: "spike_light_matrix_rotate" },
    { kind: "block", type: "spike_light_matrix_set_orientation" },
    { kind: "block", type: "spike_power_button_light" },
  ];
}

function buildDisplayContents() {
  return [
    withTextInput("spike_display_write_for_seconds", "TEXT", "Hello"),
    withCoreLightInputs("spike_display_text", "Hello"),
    { kind: "block", type: "spike_display_set_image_for_seconds" },
    { kind: "block", type: "spike_display_image" },
    { kind: "block", type: "spike_display_next_image" },
    { kind: "block", type: "spike_display_show_mode" },
    { kind: "block", type: "spike_display_hide" },
  ];
}

function buildSoundContents() {
  return [
    { kind: "block", type: "spike_speaker_beep" },
    { kind: "block", type: "spike_stop_all_sounds" },
    { kind: "block", type: "spike_change_volume_by" },
    { kind: "block", type: "spike_set_volume" },
    { kind: "block", type: "spike_volume" },
  ];
}

function buildMusicContents() {
  return [
    { kind: "block", type: "spike_music_play_drum" },
    { kind: "block", type: "spike_music_rest" },
    { kind: "block", type: "spike_music_play_note" },
    { kind: "block", type: "spike_music_set_instrument" },
    { kind: "block", type: "spike_music_set_tempo" },
    { kind: "block", type: "spike_music_change_tempo" },
    { kind: "block", type: "spike_music_tempo_value" },
  ];
}

function buildSensorContents() {
  return [
    { kind: "block", type: "spike_color_sensor_is_color" },
    { kind: "block", type: "spike_color_sensor_color" },
    { kind: "block", type: "spike_color_sensor_reflection_compare" },
    { kind: "block", type: "spike_color_sensor_reflected" },
    { kind: "block", type: "spike_force_sensor_state" },
    { kind: "block", type: "spike_force_sensor_percentage" },
    { kind: "block", type: "spike_distance_sensor_compare" },
    { kind: "block", type: "spike_distance_sensor_distance" },
    { kind: "block", type: "spike_motion_sensor_is_tilted" },
    { kind: "block", type: "spike_motion_sensor_face_up" },
    { kind: "block", type: "spike_motion_sensor_is_shaken" },
    { kind: "block", type: "spike_motion_sensor_tilt_angle" },
    { kind: "block", type: "spike_motion_sensor_set_yaw_angle" },
    { kind: "block", type: "spike_button_is_pressed" },
    { kind: "block", type: "spike_timer_value" },
    { kind: "block", type: "spike_timer_reset" },
  ];
}

function buildMoreSensorContents() {
  return [
    { kind: "block", type: "spike_color_sensor_raw_channel" },
    { kind: "block", type: "spike_motion_sensor_acceleration" },
    { kind: "block", type: "spike_motion_sensor_angular_velocity" },
    { kind: "block", type: "spike_motion_sensor_orientation" },
    { kind: "block", type: "spike_motion_sensor_gesture" },
    { kind: "block", type: "spike_motion_sensor_set_orientation" },
  ];
}

function buildWeatherContents() {
  return [
    withCoreLightInputs("spike_weather_set_location", "Billund"),
    { kind: "block", type: "spike_weather_location" },
    { kind: "block", type: "spike_weather_temperature" },
    { kind: "block", type: "spike_weather_wind_speed" },
    { kind: "block", type: "spike_weather_is_condition" },
    { kind: "block", type: "spike_weather_precipitation" },
    { kind: "block", type: "spike_weather_pressure" },
    { kind: "block", type: "spike_weather_wind_direction" },
    { kind: "block", type: "spike_weather_reset_time" },
    { kind: "block", type: "spike_weather_change_time" },
    { kind: "block", type: "spike_weather_set_forecast" },
    { kind: "block", type: "spike_weather_time_offset" },
  ];
}

function buildLineGraphContents() {
  return [
    withNumberInput("spike_line_graph_plot", "VALUE", 0),
    { kind: "block", type: "spike_line_graph_get_value" },
    { kind: "block", type: "spike_line_graph_clear_color" },
    { kind: "block", type: "spike_line_graph_clear" },
    { kind: "block", type: "spike_line_graph_timer_value" },
    { kind: "block", type: "spike_line_graph_reset_timer" },
    { kind: "block", type: "spike_line_graph_show" },
    { kind: "block", type: "spike_line_graph_hide" },
  ];
}

function buildBarGraphContents() {
  return [
    withNumberInput("spike_bar_graph_change_value", "VALUE", 1),
    withNumberInput("spike_bar_graph_set_value", "VALUE", 1),
    { kind: "block", type: "spike_bar_graph_get_value" },
    { kind: "block", type: "spike_bar_graph_clear" },
    { kind: "block", type: "spike_bar_graph_show" },
    { kind: "block", type: "spike_bar_graph_hide" },
  ];
}

function buildEventsContents() {
  return [
    { kind: "block", type: "spike_when_started" },
    { kind: "block", type: "spike_when_color_is" },
    { kind: "block", type: "spike_when_force_sensor" },
    { kind: "block", type: "spike_when_distance_sensor" },
    { kind: "block", type: "spike_when_tilted" },
    { kind: "block", type: "spike_when_face_up" },
    { kind: "block", type: "spike_when_shaken" },
    { kind: "block", type: "spike_when_button" },
    { kind: "block", type: "spike_when_timer_greater" },
    { kind: "block", type: "spike_when_condition" },
    { kind: "block", type: "spike_when_receive" },
    { kind: "block", type: "spike_broadcast" },
  ];
}

function buildControlContents() {
  return [
    { kind: "block", type: "spike_wait_seconds" },
    { kind: "block", type: "spike_repeat_times" },
    { kind: "block", type: "spike_forever" },
    { kind: "block", type: "spike_if" },
    { kind: "block", type: "spike_if_else" },
    { kind: "block", type: "spike_wait_until" },
    { kind: "block", type: "spike_repeat_until" },
    { kind: "block", type: "spike_stop_other_stacks" },
    { kind: "block", type: "spike_stop" },
  ];
}

function buildOperatorsContents() {
  return [
    withNumberInputs("spike_operator_random", { FROM: 1, TO: 10 }),
    withNumberInputs("spike_operator_add", { A: 0, B: 0 }),
    withNumberInputs("spike_operator_subtract", { A: 0, B: 0 }),
    withNumberInputs("spike_operator_multiply", { A: 0, B: 0 }),
    withNumberInputs("spike_operator_divide", { A: 0, B: 0 }),
    withSpikeCompare("<"),
    withSpikeCompare("="),
    withSpikeCompare(">"),
    { kind: "block", type: "spike_operator_and" },
    { kind: "block", type: "spike_operator_or" },
    { kind: "block", type: "spike_operator_not" },
    withNumberBetweenInputs(),
    withTextInputs("spike_text_join", { A: "apple", B: "banana" }),
    withSpikeTextLetterOf(),
    withTextInput("spike_text_length", "TEXT", "apple"),
    withTextContainsInputs(),
    withNumberInputs("spike_operator_mod", { A: 0, B: 0 }),
    withNumberInput("spike_operator_round", "VALUE", 0),
    withNumberInput("spike_operator_abs", "VALUE", 0),
  ];
}

function buildVariablesSectionContents(targetWorkspace) {
  const variables = (Blockly.Variables.flyoutCategory(targetWorkspace, false) || []).filter(
    (item) => item?.kind !== "button",
  );
  const lists = targetWorkspace.getVariableMap().getVariablesOfType("list");
  const scalarVariables = targetWorkspace.getVariableMap().getVariablesOfType("");
  [...scalarVariables, ...lists].forEach((variable) => {
    const callbackKey = `${SPIKE_DELETE_VARIABLE_PREFIX}${variable.getId()}`;
    targetWorkspace.registerButtonCallback(callbackKey, () => {
      const kind = variable.getType() === "list" ? "list" : "variable";
      Blockly.dialog.confirm(`Delete ${kind} “${variable.name}”?`, (confirmed) => {
        if (!confirmed) return;
        targetWorkspace.deleteVariableById(variable.getId());
        targetWorkspace.refreshToolboxSelection?.();
        window.setTimeout(() => {
          const toolbox = targetWorkspace.getToolbox?.();
          const variablesCategory = toolbox
            ?.getToolboxItems?.()
            .find((item) => item.getName?.() === "Variables");
          if (variablesCategory) toolbox.setSelectedItem?.(variablesCategory);
        }, 0);
      });
    });
  });
  return [
    { kind: "button", text: "Make a Variable", callbackkey: SPIKE_CREATE_VARIABLE_BUTTON },
    { kind: "button", text: "Make a List", callbackkey: SPIKE_CREATE_LIST_BUTTON },
    ...variables,
    ...scalarVariables.map((variable) => ({
      kind: "button",
      text: `Delete ${variable.name}`,
      callbackkey: `${SPIKE_DELETE_VARIABLE_PREFIX}${variable.getId()}`,
    })),
    ...lists.map((variable) => ({
      kind: "block",
      type: "spike_list_variable",
      fields: { LIST: { id: variable.getId() } },
    })),
    ...lists.map((variable) => ({
      kind: "button",
      text: `Delete ${variable.name}`,
      callbackkey: `${SPIKE_DELETE_VARIABLE_PREFIX}${variable.getId()}`,
    })),
  ];
}

function buildMyBlocksSectionContents(targetWorkspace) {
  const customBlocks = targetWorkspace
    .getBlocksByType(SPIKE_MY_BLOCK_DEFINITION, false)
    .flatMap((definition) => {
      const spec = normalizeMyBlockSpec(definition.saveExtraState?.());
      if (!spec.parts.length) return [];
      const inputs = {};
      spec.parts.forEach((part) => {
        if (part.kind === "value") {
          inputs[`ARG_${part.id}`] = { shadow: { type: "text", fields: { TEXT: "" } } };
        }
      });
      return [
        { kind: "block", type: SPIKE_MY_BLOCK_CALL, extraState: spec, inputs },
      ];
    });
  const procedureCalls = Blockly.Procedures.flyoutCategory(targetWorkspace, false).filter(
    (item) => item?.kind === "block" && item.type === "procedures_callnoreturn",
  );
  return [
    { kind: "button", text: "Make a Block", callbackkey: SPIKE_CREATE_BLOCK_BUTTON },
    ...customBlocks,
    ...procedureCalls,
  ];
}

function normalizeMyBlockSpec(value) {
  const procedureId = String(value?.procedureId || "").trim() || `my-block-${Blockly.utils.idGenerator.genUid()}`;
  const parts = Array.isArray(value?.parts)
    ? value.parts
        .map((part, index) => {
          const kind = part?.kind === "boolean" ? "boolean" : part?.kind === "value" ? "value" : "label";
          const text = String(kind === "label" ? part?.text || "" : part?.name || "").trim();
          return {
            id: String(part?.id || `part-${index}-${Blockly.utils.idGenerator.genUid()}`),
            kind,
            ...(kind === "label"
              ? { text }
              : { name: text || (kind === "boolean" ? "boolean" : "number or text") }),
          };
        })
        .filter((part) => part.kind !== "label" || part.text)
    : [];
  return { procedureId, parts };
}

function myBlockPythonName(spec) {
  const label = spec.parts
    .filter((part) => part.kind === "label")
    .map((part) => part.text)
    .join(" ")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  const suffix = spec.procedureId.replace(/[^a-zA-Z0-9]+/g, "").slice(-8).toLowerCase();
  return `${label || "my_block"}_${suffix || "custom"}`;
}

function myBlockArgumentName(part, index) {
  const name = String(part?.name || "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return name || `input_${index + 1}`;
}

function rebuildMyBlockCall(block) {
  [...block.inputList].forEach((input) => block.removeInput(input.name, true));
  const spec = normalizeMyBlockSpec(block.myBlockSpec_);
  block.myBlockSpec_ = spec;
  spec.parts.forEach((part) => {
    if (part.kind === "label") {
      block.appendDummyInput(`PART_${part.id}`).appendField(part.text);
      return;
    }
    block
      .appendValueInput(`ARG_${part.id}`)
      .setCheck(part.kind === "boolean" ? "Boolean" : null);
  });
  block.setInputsInline(true);
}

function rebuildMyBlockDefinition(block) {
  [...block.inputList].forEach((input) => block.removeInput(input.name, true));
  const spec = normalizeMyBlockSpec(block.myBlockSpec_);
  block.myBlockSpec_ = spec;
  block.appendDummyInput("DEFINE").appendField("define");
  spec.parts.forEach((part) => {
    if (part.kind === "label") {
      block.appendDummyInput(`PART_${part.id}`).appendField(part.text);
    } else {
      block
        .appendValueInput(`ARG_${part.id}`)
        .setCheck(part.kind === "boolean" ? "Boolean" : null);
    }
  });
  block.setNextStatement(true);
  block.setInputsInline(true);
}

function ensureMyBlockDefinitionArguments(block) {
  if (!block?.workspace || block.isDisposed?.() || block.__rebuildingMyBlockArguments) return;
  block.__rebuildingMyBlockArguments = true;
  const spec = normalizeMyBlockSpec(block.myBlockSpec_);
  try {
    spec.parts.forEach((part) => {
      if (part.kind === "label") return;
      const connection = block.getInput(`ARG_${part.id}`)?.connection;
      if (!connection) return;
      const current = connection.targetBlock();
      if (current) {
        if (current.isShadow?.()) current.setShadow(false);
        return;
      }
      const argument = block.workspace.newBlock(SPIKE_MY_BLOCK_ARGUMENT);
      argument.loadExtraState({ ...part, procedureId: spec.procedureId });
      argument.initSvg?.();
      argument.render?.();
      connection.connect(argument.outputConnection);
    });
  } finally {
    block.__rebuildingMyBlockArguments = false;
  }
}

function registerMyBlockDefinitions() {
  Blockly.Blocks.spike_list_variable = {
    init() {
      this.appendDummyInput("LIST_NAME").appendField(
        new Blockly.FieldVariable("list", null, ["list"], "list"),
        "LIST",
      );
      this.setStyle("variable_blocks");
      this.setOutput(true, "Array");
    },
  };

  Blockly.Blocks[SPIKE_MY_BLOCK_CALL] = {
    init() {
      this.myBlockSpec_ = normalizeMyBlockSpec(null);
      this.setStyle("procedure_blocks");
      this.setPreviousStatement(true);
      this.setNextStatement(true);
      rebuildMyBlockCall(this);
    },
    saveExtraState() {
      return normalizeMyBlockSpec(this.myBlockSpec_);
    },
    loadExtraState(state) {
      this.myBlockSpec_ = normalizeMyBlockSpec(state);
      rebuildMyBlockCall(this);
    },
  };

  Blockly.Blocks[SPIKE_MY_BLOCK_DEFINITION] = {
    init() {
      this.myBlockSpec_ = normalizeMyBlockSpec(null);
      this.setStyle("procedure_blocks");
      rebuildMyBlockDefinition(this);
    },
    saveExtraState() {
      return normalizeMyBlockSpec(this.myBlockSpec_);
    },
    loadExtraState(state) {
      this.myBlockSpec_ = normalizeMyBlockSpec(state);
      rebuildMyBlockDefinition(this);
    },
    onchange() {
      ensureMyBlockDefinitionArguments(this);
    },
  };

  Blockly.Blocks[SPIKE_MY_BLOCK_ARGUMENT] = {
    init() {
      this.myBlockArgument_ = { id: "", kind: "value", name: "input", procedureId: "" };
      this.appendDummyInput("NAME").appendField("input", "ARGUMENT_NAME");
      this.setStyle("procedure_blocks");
      this.setOutput(true);
    },
    saveExtraState() {
      return { ...this.myBlockArgument_ };
    },
    loadExtraState(state) {
      this.myBlockArgument_ = { ...this.myBlockArgument_, ...state };
      this.setFieldValue(String(state?.name || "input"), "ARGUMENT_NAME");
      this.setOutput(true, state?.kind === "boolean" ? "Boolean" : null);
    },
  };
}

export function createSpikeMyBlockDefinition(targetWorkspace, draft) {
  const spec = normalizeMyBlockSpec({
    procedureId: `my-block-${Blockly.utils.idGenerator.genUid()}`,
    parts: draft?.parts,
  });
  if (!targetWorkspace || !spec.parts.some((part) => part.kind === "label" && part.text)) return null;
  const metrics = targetWorkspace.getMetrics?.();
  const flyoutWidth = Number(targetWorkspace.__pycollabSpikeFlyoutWidth || 0);
  const workspaceScale = Number(targetWorkspace.scale || 1);
  const block = Blockly.serialization.blocks.append(
    {
      type: SPIKE_MY_BLOCK_DEFINITION,
      extraState: spec,
      x: Number(metrics?.viewLeft || 0) + (flyoutWidth + 72) / workspaceScale,
      y: Number(metrics?.viewTop || 0) + 48,
    },
    targetWorkspace,
    { recordUndo: true },
  );
  ensureMyBlockDefinitionArguments(block);
  targetWorkspace.refreshToolboxSelection?.();
  block.select?.();
  return block;
}

function uniqueProcedureName(name, workspace) {
  const baseName = String(name || "").trim() || "my block";
  let candidate = baseName;
  let suffix = 2;
  while (Blockly.Procedures.isNameUsed(candidate, workspace)) {
    candidate = `${baseName} ${suffix}`;
    suffix += 1;
  }
  return candidate;
}

const BASE_CATEGORY_FLOW = [
  { meta: CATEGORY_META.motors, buildContents: buildMotorContents },
  { meta: CATEGORY_META.movement, buildContents: buildMovementContents },
  { meta: CATEGORY_META.light, buildContents: buildLightContents },
  { meta: CATEGORY_META.sound, buildContents: buildSoundContents },
  { meta: CATEGORY_META.events, buildContents: buildEventsContents },
  { meta: CATEGORY_META.control, buildContents: buildControlContents },
  { meta: CATEGORY_META.sensors, buildContents: buildSensorContents },
  { meta: CATEGORY_META.operators, buildContents: buildOperatorsContents },
];

function buildEnabledCategorySections(enabledExtensions) {
  const normalized = new Set(normalizePackIds(enabledExtensions));
  const extensionSections = EXTENSION_PACKS
    .filter((pack) => normalized.has(pack.id))
    .map((pack) => EXTENSION_CATEGORY_REGISTRY[pack.id])
    .filter(Boolean);
  return [
    ...BASE_CATEGORY_FLOW,
    { meta: CATEGORY_META.variables, buildContents: buildVariablesSectionContents },
    { meta: CATEGORY_META.myBlocks, buildContents: buildMyBlocksSectionContents },
    ...extensionSections,
  ];
}

function buildContinuousFlyoutContents(targetWorkspace) {
  const sections = buildEnabledCategorySections(targetWorkspace?.pycollabSpike?.extensions);
  return sections.flatMap((section, index) => [
    { kind: "label", text: section.meta.name },
    ...(section.buildContents(targetWorkspace) || []),
    { kind: "sep", gap: index === sections.length - 1 ? 88 : 42 },
  ]);
}

export function buildSpikeToolbox(enabledExtensions) {
  const contents = buildEnabledCategorySections(enabledExtensions).map(({ meta }) => createCategory(meta));

  return {
    kind: "categoryToolbox",
    contents,
  };
}

export function registerSpikeWorkspaceCallbacks(
  workspace,
  { onCreateMyBlock, onCreateVariable, onCreateList } = {},
) {
  if (!workspace) return;

  workspace.registerButtonCallback(SPIKE_CREATE_VARIABLE_BUTTON, (button) => {
    if (typeof onCreateVariable === "function") {
      onCreateVariable(button.getTargetWorkspace());
      return;
    }
    Blockly.Variables.createVariableButtonHandler(button.getTargetWorkspace());
  });

  workspace.registerButtonCallback(SPIKE_CREATE_LIST_BUTTON, (button) => {
    if (typeof onCreateList === "function") {
      onCreateList(button.getTargetWorkspace());
      return;
    }
    Blockly.Variables.createVariableButtonHandler(button.getTargetWorkspace(), undefined, "list");
  });

  workspace.registerButtonCallback(SPIKE_CREATE_BLOCK_BUTTON, (button) => {
    if (typeof onCreateMyBlock === "function") {
      onCreateMyBlock(button.getTargetWorkspace());
      return;
    }
    const targetWorkspace = button.getTargetWorkspace();
    Blockly.dialog.prompt("Name your block", "my block", (requestedName) => {
      if (requestedName == null || !String(requestedName).trim()) return;
      const name = uniqueProcedureName(requestedName, targetWorkspace);
      const metrics = typeof targetWorkspace.getMetrics === "function" ? targetWorkspace.getMetrics() : null;
      const flyoutWidth = Number(targetWorkspace.__pycollabSpikeFlyoutWidth || 0);
      const workspaceScale = Number(targetWorkspace.scale || 1);
      const block = Blockly.serialization.blocks.append(
        {
          type: "procedures_defnoreturn",
          fields: { NAME: name },
          x: Number(metrics?.viewLeft || 0) + (flyoutWidth + 72) / workspaceScale,
          y: Number(metrics?.viewTop || 0) + 48,
        },
        targetWorkspace,
        { recordUndo: true },
      );
      targetWorkspace.refreshToolboxSelection?.();
      block.select?.();
    });
  });

  const flowMetas = [
    ...BASE_CATEGORY_FLOW.map(({ meta }) => meta),
    ...Object.values(EXTENSION_CATEGORY_REGISTRY).map(({ meta }) => meta),
    CATEGORY_META.variables,
    CATEGORY_META.myBlocks,
  ];
  const registeredIds = new Set();

  flowMetas.forEach((meta) => {
    if (!meta?.id || registeredIds.has(meta.id)) return;
    registeredIds.add(meta.id);
    workspace.registerToolboxCategoryCallback(getFlowCategoryCallbackKey(meta.id), (targetWorkspace) => {
      return buildContinuousFlyoutContents(targetWorkspace);
    });
  });
}

export function getSpikeCategoryName(categoryId) {
  return Object.values(CATEGORY_META).find((meta) => meta.id === resolveSpikeCategoryId(categoryId))?.name || "";
}

export function resolveSpikeCategoryId(value) {
  const normalized = String(value || "").trim();
  if (!normalized) return "";
  const match = Object.values(CATEGORY_META).find(
    (meta) => meta.id === normalized || meta.name === normalized,
  );
  return match?.id || normalized;
}

let spikeBlocksRegistered = false;
let spikeTheme = null;

function ensureSpikeActuatorTrackingSetup(generator) {
  generator.definitions_.import_spike_actuator_motor = "import motor";
  generator.definitions_.spike_actuator_tracking = `_spike_active_motor_ports = set()

def spike_mark_motors_active(*ports):
  for motor_port in ports:
    _spike_active_motor_ports.add(motor_port)

def spike_mark_motors_stopped(*ports):
  for motor_port in ports:
    _spike_active_motor_ports.discard(motor_port)

def spike_stop_all_actuators():
  for motor_port in tuple(_spike_active_motor_ports):
    try:
      motor.stop(motor_port)
    except Exception:
      pass
    spike_mark_motors_stopped(motor_port)`;
}

function ensureSpikeRuntimeImports(generator) {
  generator.definitions_.import_spike_3_core = "import color, color_sensor, distance_sensor, force_sensor, motor, motor_pair, orientation, random, runloop, time";
  generator.definitions_.import_spike_3_hub = "from hub import button, light, light_matrix, motion_sensor, port, sound";
}

function ensureSpikeCooperativeRuntimeSetup(generator) {
  if (!generator.pycollabAsyncRuntime_) return;
  ensureSpikeRuntimeImports(generator);
  ensureSpikeActuatorTrackingSetup(generator);
  generator.definitions_.spike_cooperative_runtime = `class _SpikeStopStack(Exception):
  pass

def _spike_begin(stack_id):
  state = _spike_stack_states[stack_id]
  state["generation"] += 1
  state["running"] = True
  state["finished"] = False
  return {"stack_id": stack_id, "generation": state["generation"]}

def _spike_finish(context):
  state = _spike_stack_states.get(context["stack_id"])
  if state is not None and state["generation"] == context["generation"]:
    state["running"] = False
    state["finished"] = True

def _spike_context_cancelled(context):
  if not _spike_program_running:
    return True
  state = _spike_stack_states.get(context["stack_id"])
  return state is None or state["cancelled_through"] >= context["generation"]

def _spike_check(context):
  if _spike_context_cancelled(context):
    raise _SpikeStopStack()

async def _spike_yield(context):
  _spike_check(context)
  await runloop.sleep_ms(1)
  _spike_check(context)

async def _spike_wait_ms(context, milliseconds):
  try:
    remaining = max(0, int(milliseconds))
  except Exception:
    remaining = 0
  if remaining == 0:
    await _spike_yield(context)
    return
  while remaining > 0:
    _spike_check(context)
    interval = min(20, remaining)
    await runloop.sleep_ms(interval)
    remaining -= interval
  _spike_check(context)

async def spike_wait_for_seconds(context, seconds):
  try:
    milliseconds = int(float(seconds) * 1000)
  except Exception:
    milliseconds = 0
  await _spike_wait_ms(context, milliseconds)

async def _spike_await(context, awaitable):
  _spike_check(context)
  result = await awaitable
  _spike_check(context)
  return result

async def _spike_motor_await(context, ports, awaitable):
  spike_mark_motors_active(*ports)
  try:
    return await _spike_await(context, awaitable)
  except Exception:
    if _spike_context_cancelled(context):
      raise _SpikeStopStack()
    raise
  finally:
    spike_mark_motors_stopped(*ports)

def _spike_stop_other_stacks(context):
  for stack_id, state in _spike_stack_states.items():
    if stack_id == context["stack_id"]:
      continue
    if state["running"]:
      state["cancelled_through"] = max(
        state["cancelled_through"],
        state["generation"],
      )
    elif state["startup"] and state["generation"] == 0:
      state["cancelled_through"] = max(state["cancelled_through"], 1)

def _spike_stop_all(context):
  global _spike_program_running
  _spike_program_running = False
  for state in _spike_stack_states.values():
    cancellation_generation = state["generation"]
    if state["startup"] and cancellation_generation == 0:
      cancellation_generation = 1
    state["cancelled_through"] = max(
      state["cancelled_through"],
      cancellation_generation,
    )
  spike_stop_all_actuators()
  raise _SpikeStopStack()`;
}

function ensureSpikeGeneratorSetup(generator) {
  ensureSpikeActuatorTrackingSetup(generator);
  ensureSpikeRuntimeImports(generator);
  ensureSpikeCooperativeRuntimeSetup(generator);
  const asyncRuntime = Boolean(generator.pycollabAsyncRuntime_);
  const runtimeContextParameter = asyncRuntime ? "_spike_context, " : "";
  const runtimeAsyncPrefix = asyncRuntime ? "async " : "";
  const awaitRuntimeOperation = (awaitable) =>
    asyncRuntime
      ? `await _spike_await(_spike_context, ${awaitable})`
      : `_spike_run(${awaitable})`;
  const awaitRuntimeMotorOperation = (ports, awaitable) =>
    asyncRuntime
      ? `await _spike_motor_await(_spike_context, (${ports}), ${awaitable})`
      : `_spike_run(${awaitable})`;
  const awaitRuntimeDelay = (seconds) =>
    asyncRuntime
      ? `await spike_wait_for_seconds(_spike_context, ${seconds})`
      : `spike_wait_for_seconds(${seconds})`;
  const runtimeScheduling = asyncRuntime
    ? ""
    : `def _spike_sleep_ms(milliseconds):
  try:
    time.sleep_ms(max(0, int(milliseconds)))
  except Exception:
    import time as _time
    _time.sleep(min(max(0, int(milliseconds)) / 1000, 0.02))

def spike_wait_for_seconds(seconds):
  try:
    milliseconds = int(float(seconds) * 1000)
  except Exception:
    milliseconds = 0
  _spike_sleep_ms(milliseconds)

def spike_wait_for_active_actuators():
  while _spike_active_motor_ports:
    spike_wait_for_seconds(0.02)

def _spike_run(awaitable):
  return runloop.run(awaitable)`;
  const runtimeBroadcasting = asyncRuntime
    ? `def spike_broadcast(message):
  key = str(message)
  generation = _message_bus.get(key, 0) + 1
  _message_bus[key] = generation
  return generation

def spike_received_count(message):
  return _message_bus.get(str(message), 0)

def spike_received(message):
  return spike_received_count(message) > 0

def spike_broadcast_ack(message, generation, stack_id):
  waiter_key = (str(message), int(generation))
  pending = _message_waiters.get(waiter_key)
  if pending is None:
    return
  pending.discard(stack_id)
  if not pending:
    _message_waiters.pop(waiter_key, None)

async def spike_broadcast_and_wait(context, message, receiver_ids):
  key = str(message)
  generation = spike_broadcast(key)
  pending = set()
  for receiver_id in receiver_ids:
    state = _spike_stack_states.get(receiver_id)
    if (
      receiver_id != context["stack_id"]
      and state is not None
      and not state["running"]
    ):
      pending.add(receiver_id)
  if not pending:
    return
  waiter_key = (key, generation)
  _message_waiters[waiter_key] = pending
  try:
    while waiter_key in _message_waiters:
      await _spike_wait_ms(context, 20)
  finally:
    _message_waiters.pop(waiter_key, None)`
    : `def spike_broadcast(message):
  key = str(message)
  _message_bus[key] = _message_bus.get(key, 0) + 1

def spike_received_count(message):
  return _message_bus.get(str(message), 0)

def spike_received(message):
  return spike_received_count(message) > 0

def spike_stop_other_stacks_value():
  global _spike_stop_other_stacks_requested, _spike_stop_other_stacks_requester
  _spike_stop_other_stacks_requested = True
  _spike_stop_other_stacks_requester = _spike_current_stack`;
  generator.definitions_.import_spike_3_app = createSpikeHostBridgePythonRuntime();
  generator.definitions_.spike_runtime = `class Timer:
  def __init__(self):
    self.reset()
  def reset(self):
    try:
      self._started_at = time.ticks_ms()
    except Exception:
      import time as _time
      self._started_at = int(_time.time() * 1000)
  def now(self):
    try:
      return time.ticks_diff(time.ticks_ms(), self._started_at)
    except Exception:
      import time as _time
      return int(_time.time() * 1000) - self._started_at

timer = Timer()
drive_base_left_port = port.A
drive_base_right_port = port.B
drive_base_rotation_cm = 17.5
_spike_drive_pair_ready = False
_spike_paired_motor_ports = None
_message_bus = {}
_message_waiters = {}
_spike_stop_other_stacks_requested = False
_spike_current_stack = None
_spike_stop_other_stacks_requester = None
_spike_motor_speeds = {}
_spike_motor_relative_offsets = {}
_spike_motor_stop_methods = {}
_spike_motor_acceleration_profiles = {}
_spike_motor_deceleration_profiles = {}
_spike_motor_stall_detection = {}
_spike_movement_stop_method = "brake"
_spike_movement_default_speed = 50
_spike_movement_acceleration_profile = "medium"
_spike_movement_acceleration_time = 1.0
_spike_movement_deceleration_time = 1.0
_spike_movement_max_power = 100
_spike_display_index = 0
_spike_volume = 100
_spike_music_tempo = 120
_spike_music_instrument = "Piano"
_spike_light_brightness = 100
_spike_light_orientation = orientation.UP
_spike_motion_sensor_up = "top"
_spike_line_graph_store = {"teal": [], "pink": [], "yellow": [], "blue": []}
_spike_bar_graph_store = {"teal": 0, "pink": 0, "yellow": 0, "blue": 0}
_spike_line_graph_timer = Timer()
_spike_weather_location = "Billund"
_spike_weather_offset_hours = 0
_spike_weather_forecast = ("tomorrow", 12)

${runtimeScheduling}

def _spike_velocity(percent):
  try:
    return int(float(percent) * 10)
  except Exception:
    return 0

def spike_pair_motors(left, right):
  global _spike_drive_pair_ready
  global _spike_paired_motor_ports
  desired_ports = (left, right)
  if _spike_paired_motor_ports != desired_ports:
    if _spike_paired_motor_ports is not None:
      motor_pair.stop(motor_pair.PAIR_1)
      spike_mark_motors_stopped(*_spike_paired_motor_ports)
      motor_pair.unpair(motor_pair.PAIR_1)
    motor_pair.pair(motor_pair.PAIR_1, left, right)
    _spike_paired_motor_ports = desired_ports
  _spike_drive_pair_ready = desired_ports == (
    drive_base_left_port,
    drive_base_right_port,
  )

def spike_set_drive_base(pair_name):
  global drive_base_left_port
  global drive_base_right_port
  ports = str(pair_name or "A+B").split("+", 1)
  left = getattr(port, ports[0], port.A) if len(ports) > 0 and ports[0] else port.A
  right = getattr(port, ports[1], port.B) if len(ports) > 1 and ports[1] else port.B
  drive_base_left_port = left
  drive_base_right_port = right
  spike_pair_motors(left, right)

def spike_ensure_drive_pair():
  if _spike_drive_pair_ready:
    return
  spike_pair_motors(drive_base_left_port, drive_base_right_port)

def spike_set_drive_rotation_scale(distance, unit):
  global drive_base_rotation_cm
  try:
    scale = float(distance)
  except Exception:
    scale = 17.5
  drive_base_rotation_cm = scale * (2.54 if str(unit or "cm") == "in" else 1)
  print(f"[spike] motor rotation -> {drive_base_rotation_cm}cm")

def spike_signed_speed(direction, magnitude):
  try:
    speed = abs(int(float(magnitude)))
  except Exception:
    speed = 0
  return -speed if str(direction or "").lower() in {"counterclockwise", "backward", "reverse"} else speed

def spike_motor(port):
  return port

def spike_try_call(target, method_name, *args):
  fn = getattr(target, method_name, None)
  if callable(fn):
    try:
      return fn(*args)
    except Exception:
      return None
  return None

def spike_temp_speed(port, speed):
  try:
    speed_value = int(float(speed))
  except Exception:
    speed_value = 0
  return _spike_velocity(speed_value)

def spike_motor_position_value(port):
  try:
    return motor.absolute_position(port)
  except Exception:
    return 0

def spike_motor_relative_position_value(port):
  try:
    return motor.relative_position(port)
  except Exception:
    offset = _spike_motor_relative_offsets.get(str(port or "A"), 0)
    return spike_motor_position_value(port) - offset

def spike_motor_set_relative_position_value(port, value):
  try:
    next_value = float(value)
  except Exception:
    next_value = 0
  try:
    motor.reset_relative_position(port, int(next_value))
  except Exception:
    _spike_motor_relative_offsets[str(port or "A")] = spike_motor_position_value(port) - next_value

${runtimeAsyncPrefix}def spike_motor_go_to_relative_position(${runtimeContextParameter}port, value, speed):
  ${awaitRuntimeMotorOperation("port,", "motor.run_to_relative_position(port, int(float(value)), spike_temp_speed(port, speed))")}
  spike_mark_motors_stopped(port)

def spike_motor_start_power(port, power):
  motor.set_duty_cycle(port, int(float(power)) * 100)
  spike_mark_motors_active(port)

def spike_motor_start_speed_value(port, speed):
  value = spike_temp_speed(port, speed)
  motor.run(port, value)
  spike_mark_motors_active(port)

def spike_motor_power_value(port):
  try:
    return int(motor.get_duty_cycle(port) / 100)
  except Exception:
    return 0

def spike_motor_set_stop_method_value(port, method):
  _spike_motor_stop_methods[str(port or "A")] = str(method or "brake")

def spike_motor_set_acceleration_profile_value(port, profile):
  _spike_motor_acceleration_profiles[str(port or "A")] = str(profile or "medium")

def spike_motor_set_deceleration_profile_value(port, profile):
  _spike_motor_deceleration_profiles[str(port or "A")] = str(profile or "medium")

def spike_motor_set_stall_detection_value(port, enabled):
  flag = str(enabled or "off") == "on"
  _spike_motor_stall_detection[str(port or "A")] = flag
  spike_try_call(spike_motor(port), "set_stall_detection", flag)

${runtimeAsyncPrefix}def spike_motor_run_for_value(${runtimeContextParameter}port, value, unit, speed):
  signed_speed = spike_temp_speed(port, speed)
  unit_name = str(unit or "rotations")
  try:
    amount = float(value)
  except Exception:
    amount = 0
  if unit_name == "seconds":
    ${awaitRuntimeMotorOperation("port,", "motor.run_for_time(port, int(amount * 1000), signed_speed)")}
    spike_mark_motors_stopped(port)
    return
  if unit_name == "degrees":
    ${awaitRuntimeMotorOperation("port,", "motor.run_for_degrees(port, int(amount), signed_speed)")}
    spike_mark_motors_stopped(port)
    return
  ${awaitRuntimeMotorOperation("port,", "motor.run_for_degrees(port, int(amount * 360), signed_speed)")}
  spike_mark_motors_stopped(port)

def spike_motor_set_degrees_counted_value(port, value):
  spike_motor_set_relative_position_value(port, value)

def spike_motor_was_interrupted_value(_port):
  return False

def spike_motor_stop(port):
  stop_method = _spike_motor_stop_methods.get(str(port or "A"), "brake")
  stop_constant = motor.HOLD if stop_method == "hold" else motor.COAST if stop_method == "coast" else motor.BRAKE
  motor.stop(port, stop=stop_constant)
  spike_mark_motors_stopped(port)

def spike_pair_ports(pair_name):
  ports = str(pair_name or "A+B").split("+", 1)
  left = ports[0] if len(ports) > 0 and ports[0] else drive_base_left_port
  right = ports[1] if len(ports) > 1 and ports[1] else drive_base_right_port
  return left, right

def spike_drive_rotations(value, unit):
  try:
    distance = float(value)
  except Exception:
    distance = 0
  unit_name = str(unit or "rotations")
  if unit_name == "rotations":
    return distance
  if unit_name == "in":
    return (distance * 2.54) / drive_base_rotation_cm if drive_base_rotation_cm else 0
  return distance / drive_base_rotation_cm if drive_base_rotation_cm else 0

def spike_movement_set_stop_method_value(method):
  global _spike_movement_stop_method
  _spike_movement_stop_method = str(method or "brake")

def spike_movement_set_acceleration_profile_value(profile):
  global _spike_movement_acceleration_profile
  _spike_movement_acceleration_profile = str(profile or "medium")

def spike_movement_set_acceleration_time_value(seconds):
  global _spike_movement_acceleration_time
  try:
    _spike_movement_acceleration_time = float(seconds)
  except Exception:
    _spike_movement_acceleration_time = 1.0

def spike_movement_set_deceleration_time_value(seconds):
  global _spike_movement_deceleration_time
  try:
    _spike_movement_deceleration_time = float(seconds)
  except Exception:
    _spike_movement_deceleration_time = 1.0

def spike_movement_set_max_power_value(value):
  global _spike_movement_max_power
  try:
    _spike_movement_max_power = max(0, min(100, int(float(value))))
  except Exception:
    _spike_movement_max_power = 100

def spike_drive_stop():
  spike_ensure_drive_pair()
  stop_constant = motor.HOLD if _spike_movement_stop_method == "hold" else motor.COAST if _spike_movement_stop_method == "coast" else motor.BRAKE
  motor_pair.stop(motor_pair.PAIR_1, stop=stop_constant)
  spike_mark_motors_stopped(drive_base_left_port, drive_base_right_port)

def spike_drive_tank(left_value, right_value, power_mode=False):
  try:
    left_speed = int(float(left_value))
  except Exception:
    left_speed = 0
  try:
    right_speed = int(float(right_value))
  except Exception:
    right_speed = 0
  if power_mode:
    motor.set_duty_cycle(drive_base_left_port, left_speed * 100)
    motor.set_duty_cycle(drive_base_right_port, right_speed * 100)
    spike_mark_motors_active(drive_base_left_port, drive_base_right_port)
    return
  motor.run(drive_base_left_port, _spike_velocity(left_speed))
  motor.run(drive_base_right_port, _spike_velocity(right_speed))
  spike_mark_motors_active(drive_base_left_port, drive_base_right_port)

${runtimeAsyncPrefix}def spike_move_distance_at_speed(${runtimeContextParameter}distance, unit, left_speed, right_speed):
  spike_ensure_drive_pair()
  rotations = spike_drive_rotations(distance, unit)
  direction = -1 if rotations < 0 else 1
  ${awaitRuntimeMotorOperation("drive_base_left_port, drive_base_right_port", "motor_pair.move_tank_for_degrees(motor_pair.PAIR_1, int(abs(rotations) * 360), _spike_velocity(float(left_speed) * direction), _spike_velocity(float(right_speed) * direction), stop=motor.BRAKE, acceleration=1000, deceleration=1000)")}
  spike_mark_motors_stopped(drive_base_left_port, drive_base_right_port)

${runtimeAsyncPrefix}def spike_move_steering_distance_at_speed(${runtimeContextParameter}steering, distance, unit, speed):
  spike_ensure_drive_pair()
  rotations = spike_drive_rotations(distance, unit)
  direction = -1 if rotations < 0 else 1
  speed_value = spike_temp_speed(drive_base_left_port, float(speed) * direction)
  ${awaitRuntimeMotorOperation("drive_base_left_port, drive_base_right_port", "motor_pair.move_for_degrees(motor_pair.PAIR_1, int(abs(rotations) * 360), int(float(steering)), velocity=speed_value)")}
  spike_mark_motors_stopped(drive_base_left_port, drive_base_right_port)

def spike_movement_was_interrupted_value():
  return False

def spike_motion_acceleration(axis):
  values = motion_sensor.acceleration()
  index = {"x": 0, "y": 1, "z": 2}.get(str(axis or "x"), 0)
  return values[index]

def spike_motion_angular_velocity(axis):
  values = motion_sensor.angular_velocity()
  index = {"x": 0, "y": 1, "z": 2}.get(str(axis or "x"), 0)
  return values[index]

def spike_motion_tilt_angle(axis):
  values = motion_sensor.tilt_angles()
  index = {"pitch": 0, "roll": 1, "yaw": 2}.get(str(axis or "pitch"), 0)
  return values[index]

def spike_motion_is_tilted(direction):
  pitch, roll, _yaw = motion_sensor.tilt_angles()
  target = str(direction or "up")
  if target == "up":
    return pitch > 0
  if target == "down":
    return pitch < 0
  if target == "left":
    return roll < 0
  if target == "right":
    return roll > 0
  return False

def spike_motion_orientation():
  return motion_sensor.up_face()

def spike_motion_set_orientation(up):
  global _spike_motion_sensor_up
  _spike_motion_sensor_up = str(up or "top")
  faces = {
    "front": motion_sensor.FRONT,
    "back": motion_sensor.BACK,
    "left": motion_sensor.LEFT,
    "right": motion_sensor.RIGHT,
    "top": motion_sensor.TOP,
    "bottom": motion_sensor.BOTTOM,
  }
  motion_sensor.set_yaw_face(faces.get(_spike_motion_sensor_up, motion_sensor.TOP))

def spike_motion_is_gesture(gesture):
  target = str(gesture or "shake")
  if target == "shake":
    return motion_sensor.gesture() == motion_sensor.SHAKEN
  current = motion_sensor.gesture()
  gesture_map = {"tapped": motion_sensor.TAPPED, "double_tapped": motion_sensor.DOUBLE_TAPPED, "freefall": motion_sensor.FALLING}
  if target in gesture_map:
    return current == gesture_map[target]
  return False

def spike_color_number(port):
  return color_sensor.color(port)

def spike_color_raw(port, channel):
  values = color_sensor.rgbi(port)
  index = {"red": 0, "green": 1, "blue": 2}.get(str(channel or "red"), 0)
  return values[index]

def spike_light_show_image(image):
  light_matrix.show_image(image)

${runtimeAsyncPrefix}def spike_light_write(${runtimeContextParameter}text):
  ${awaitRuntimeOperation("light_matrix.write(str(text), intensity=_spike_light_brightness)")}

def spike_light_set_brightness(value):
  global _spike_light_brightness
  _spike_light_brightness = max(0, min(100, int(float(value))))

def spike_light_rotate(direction):
  global _spike_light_orientation
  orientations = [orientation.UP, orientation.RIGHT, orientation.DOWN, orientation.LEFT]
  try:
    current_index = orientations.index(_spike_light_orientation)
  except ValueError:
    current_index = 0
  step = -1 if str(direction or "").lower() == "counterclockwise" else 1
  _spike_light_orientation = orientations[(current_index + step) % len(orientations)]
  light_matrix.set_orientation(_spike_light_orientation)

def spike_light_set_orientation(value):
  global _spike_light_orientation
  _spike_light_orientation = value
  light_matrix.set_orientation(value)

def spike_require_app(module, feature):
  if module is None:
    raise RuntimeError(feature + " requires the LEGO SPIKE app bridge, which is not available in PyCollab")
  return module

${runtimeAsyncPrefix}def spike_display_show_text(${runtimeContextParameter}text, seconds=None):
  spike_require_app(display, "Display").text(str(text))
  if seconds is not None:
    ${awaitRuntimeDelay("float(seconds)")}

${runtimeAsyncPrefix}def spike_display_show_image(${runtimeContextParameter}image, seconds=None):
  spike_require_app(display, "Display").image(image)
  if seconds is not None:
    ${awaitRuntimeDelay("float(seconds)")}

def spike_display_next_image():
  spike_require_app(display, "Display").next_image()

def spike_display_set_mode(mode):
  spike_require_app(display, "Display").mode(mode)

def spike_display_hide():
  spike_require_app(display, "Display").hide()

def spike_music_set_tempo_value(bpm):
  global _spike_music_tempo
  _spike_music_tempo = max(20, min(500, int(float(bpm))))

def spike_music_change_tempo_value(delta):
  current = spike_music_tempo_value()
  spike_music_set_tempo_value(current + int(float(delta)))

def spike_music_play_note_value(note, beats):
  module = spike_require_app(music, "Music")
  attribute = "INSTRUMENT_" + str(_spike_music_instrument).upper().replace(" ", "_").replace("-", "_")
  instrument = getattr(module, attribute, None)
  if instrument is None:
    instrument = getattr(module, "INSTRUMENT_PIANO", None)
  if instrument is None:
    raise RuntimeError("Instrument " + str(_spike_music_instrument) + " is unavailable")
  duration_ms = int((60 / _spike_music_tempo) * float(beats) * 1000)
  module.play_instrument(instrument, str(note), duration_ms)

${runtimeAsyncPrefix}def spike_music_play_drum_value(${runtimeContextParameter}drum, beats):
  spike_require_app(music, "Music").play_drum(drum)
  ${awaitRuntimeDelay("(60 / _spike_music_tempo) * float(beats)")}

${runtimeAsyncPrefix}def spike_music_rest_value(${runtimeContextParameter}beats):
  ${awaitRuntimeDelay("(60 / _spike_music_tempo) * float(beats)")}

def spike_music_set_instrument_value(instrument):
  global _spike_music_instrument
  _spike_music_instrument = str(instrument or "Piano")

def spike_music_tempo_value():
  return _spike_music_tempo

def spike_music_stop_value():
  spike_require_app(music, "Music").stop()

def spike_set_volume_value(value):
  global _spike_volume
  _spike_volume = max(0, min(100, int(float(value))))
  sound.volume(_spike_volume)

def spike_change_volume_value(delta):
  spike_set_volume_value(_spike_volume + float(delta))

def spike_line_graph_plot_value(value, color):
  key = str(color or "teal")
  bucket = _spike_line_graph_store.setdefault(key, [])
  bucket.append(float(value))
  spike_require_app(linegraph, "Line graph").plot(key, float(value))

def spike_line_graph_show(mode):
  spike_require_app(linegraph, "Line graph").show()

def spike_line_graph_hide():
  spike_require_app(linegraph, "Line graph").hide()

def spike_line_graph_clear():
  for key in _spike_line_graph_store:
    _spike_line_graph_store[key] = []
  spike_require_app(linegraph, "Line graph").clear_all()

def spike_line_graph_clear_color(color):
  _spike_line_graph_store[str(color or "teal")] = []
  spike_require_app(linegraph, "Line graph").clear(str(color or "teal"))

def spike_line_graph_get_value(color):
  values = _spike_line_graph_store.get(str(color or "teal"), [])
  return values[-1] if values else 0

def spike_line_graph_reset_timer():
  _spike_line_graph_timer.reset()

def spike_line_graph_timer_value():
  return _spike_line_graph_timer.now() / 1000

def spike_bar_graph_show_value(maximum):
  spike_require_app(bargraph, "Bar graph").show()

def spike_bar_graph_set_value(color, value):
  _spike_bar_graph_store[str(color or "teal")] = float(value)
  spike_require_app(bargraph, "Bar graph").set_value(str(color or "teal"), float(value))

def spike_bar_graph_change_value(color, delta):
  key = str(color or "teal")
  _spike_bar_graph_store[key] = _spike_bar_graph_store.get(key, 0) + float(delta)
  spike_require_app(bargraph, "Bar graph").change(str(key), float(delta))

def spike_bar_graph_get_value(color):
  return _spike_bar_graph_store.get(str(color or "teal"), 0)

def spike_bar_graph_hide():
  spike_require_app(bargraph, "Bar graph").hide()

def spike_bar_graph_clear():
  for key in _spike_bar_graph_store:
    _spike_bar_graph_store[key] = 0
  spike_require_app(bargraph, "Bar graph").clear_all()

def spike_weather_value(metric):
  metric_name = str(metric or "condition")
  module = spike_require_app(weather, "Weather")
  method_name = {
    "temperature": "temperature_c",
    "humidity": "humidity_percent",
    "precipitation": "precipitation",
    "pressure": "pressure",
    "windSpeed": "wind_speed",
    "windDirection": "wind_direction",
    "condition": "condition",
  }.get(metric_name)
  value = spike_try_call(module, method_name) if method_name else None
  if value is None:
    raise RuntimeError("Weather data is unavailable for " + metric_name)
  return value

def spike_weather_condition_value():
  value = spike_weather_value("condition")
  if not isinstance(value, str):
    raise RuntimeError("Weather condition data is unavailable")
  return value

def spike_weather_set_location_value(location):
  global _spike_weather_location
  _spike_weather_location = str(location)
  print("[weather] location", _spike_weather_location)

def spike_weather_location_value():
  return _spike_weather_location

def spike_weather_change_time_value(hours):
  global _spike_weather_offset_hours
  _spike_weather_offset_hours += float(hours)

def spike_weather_reset_time_value():
  global _spike_weather_offset_hours
  _spike_weather_offset_hours = 0

def spike_weather_set_forecast_value(day, hour):
  global _spike_weather_forecast
  _spike_weather_forecast = (day, hour)

def spike_weather_time_offset_value():
  return _spike_weather_offset_hours

def spike_weather_is_condition_value(condition):
  return spike_weather_condition_value() == str(condition or "sunny")

${runtimeBroadcasting}`;
}

function spikeStatement(generator, code) {
  ensureSpikeGeneratorSetup(generator);
  return code;
}

function spikeContinuousActuatorStatement(generator, code) {
  ensureSpikeGeneratorSetup(generator);
  generator.pycollabHasContinuousActuatorStart_ = true;
  return code;
}

function spikeFiniteMotorStatement(
  generator,
  ports,
  awaitable,
  prefix = "",
  fullRuntime = true,
) {
  if (fullRuntime) {
    ensureSpikeGeneratorSetup(generator);
  } else {
    ensureSpikeCooperativeRuntimeSetup(generator);
    ensureSpikeActuatorTrackingSetup(generator);
  }
  const portList = ports.join(", ");
  const tuple = ports.length === 1 ? `(${portList},)` : `(${portList})`;
  const operation = generator.pycollabAsyncRuntime_
    ? `await _spike_motor_await(_spike_context, ${tuple}, ${awaitable})`
    : `_spike_run(${awaitable})`;
  return `${prefix}${operation}\nspike_mark_motors_stopped(${portList})\n`;
}

function spikeExpression(generator, code, order = Order.FUNCTION_CALL) {
  ensureSpikeGeneratorSetup(generator);
  return [code, order];
}

function ensureCompactMotorSetup(generator, portName) {
  const normalizedPort = String(portName || "A").toUpperCase();
  generator.definitions_.import_spike_motor = "import motor, runloop";
  generator.definitions_.import_spike_motor_port = "from hub import port";
  generator.definitions_[`spike_motor_speed_${normalizedPort}`] = `_spike_motor_speed_${normalizedPort} = 500`;
  return `_spike_motor_speed_${normalizedPort}`;
}

function getNumberField(block, name, fallback = 0) {
  const value = block.getFieldValue(name);
  if (value == null || value === "") return Number(fallback);
  const number = Number(value);
  return Number.isFinite(number) ? number : Number(fallback);
}

function getBlockStackCode(block, generator) {
  const nextCode = block.getNextBlock ? generator.blockToCode(block.getNextBlock()) : "";
  return nextCode || generator.PASS;
}

function getValueCode(generator, block, inputName, fallback, order = Order.NONE) {
  return generator.valueToCode(block, inputName, order) || fallback;
}

export function getSpikeTheme() {
  ensureSpikeBlocksRegistered();
  return spikeTheme;
}

export function ensureSpikeBlocksRegistered() {
  if (spikeBlocksRegistered) {
    return;
  }

  if (!Blockly.registry.hasItem(Blockly.registry.Type.TOOLBOX_ITEM, SPIKE_TOOLBOX_CATEGORY_KIND)) {
    class SpikeToolboxCategory extends Blockly.ToolboxCategory {
      onClick(event) {
        const flyout = this.workspace_?.getFlyout?.();
        if (this.parentToolbox_?.getSelectedItem?.() === this && flyout?.isVisible?.()) {
          return;
        }
        super.onClick(event);
      }
    }
    Blockly.registry.register(
      Blockly.registry.Type.TOOLBOX_ITEM,
      SPIKE_TOOLBOX_CATEGORY_KIND,
      SpikeToolboxCategory,
    );
  }

  if (!pythonGenerator.__pycollabSpikeEventScrubPatched) {
    const baseScrub = pythonGenerator.scrub_.bind(pythonGenerator);
    pythonGenerator.scrub_ = (block, code, thisOnly = false) => {
      if (block?.type?.startsWith("spike_when_")) {
        return baseScrub(block, code, true);
      }
      return baseScrub(block, code, thisOnly);
    };
    pythonGenerator.__pycollabSpikeEventScrubPatched = true;
  }

  Blockly.defineBlocksWithJsonArray([
    {
      type: "spike_when_started",
      message0: "when program starts",
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Entry point for a SPIKE program.",
      helpUrl: "",
    },
    {
      type: "spike_when_color_is",
      message0: "%1 when color is %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "COLOR", options: SENSOR_COLOR_OPTIONS },
      ],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when the color sensor sees a color.",
      helpUrl: "",
    },
    {
      type: "spike_when_force_sensor",
      message0: "%1 when %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "STATE", options: FORCE_EVENT_OPTIONS },
      ],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when the force sensor changes state.",
      helpUrl: "",
    },
    {
      type: "spike_when_distance_sensor",
      message0: "%1 when %2 %3 %%",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "COMPARE", options: DISTANCE_COMPARE_OPTIONS },
        { type: "field_number", name: "DISTANCE", value: 8, min: 0, precision: 1 },
      ],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when a distance condition is met.",
      helpUrl: "",
    },
    {
      type: "spike_when_tilted",
      message0: "when tilted %1",
      args0: [{ type: "field_dropdown", name: "DIRECTION", options: TILT_DIRECTION_OPTIONS }],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when the hub is tilted.",
      helpUrl: "",
    },
    {
      type: "spike_when_face_up",
      message0: "when %1 is up",
      args0: [{ type: "field_dropdown", name: "FACE", options: FACE_OPTIONS }],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when the hub face is up.",
      helpUrl: "",
    },
    {
      type: "spike_when_shaken",
      message0: "when shaken",
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when the hub is shaken.",
      helpUrl: "",
    },
    {
      type: "spike_when_button",
      message0: "when %1 Button %2",
      args0: [
        { type: "field_dropdown", name: "BUTTON", options: BUTTON_OPTIONS },
        { type: "field_dropdown", name: "STATE", options: BUTTON_STATE_OPTIONS },
      ],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when a hub button changes state.",
      helpUrl: "",
    },
    {
      type: "spike_when_timer_greater",
      message0: "when timer > %1",
      args0: [{ type: "field_number", name: "SECONDS", value: 10, min: 0, precision: 0.1 }],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack once the timer exceeds a value.",
      helpUrl: "",
    },
    {
      type: "spike_when_condition",
      message0: "when %1",
      args0: [{ type: "input_value", name: "CONDITION", check: "Boolean" }],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when a condition is true.",
      helpUrl: "",
    },
    {
      type: "spike_when_receive",
      message0: "when I receive %1",
      args0: [{ type: "field_dropdown", name: "MESSAGE", options: MESSAGE_OPTIONS }],
      nextStatement: null,
      style: "spike_events_blocks",
      tooltip: "Run this stack when a message is broadcast.",
      helpUrl: "",
    },
    {
      type: "spike_broadcast",
      message0: "broadcast %1",
      args0: [{ type: "field_dropdown", name: "MESSAGE", options: MESSAGE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_event_blocks",
      tooltip: "Broadcast a message to other stacks.",
      helpUrl: "",
    },
    {
      type: "spike_broadcast_wait",
      message0: "broadcast %1 and wait",
      args0: [{ type: "field_dropdown", name: "MESSAGE", options: MESSAGE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_event_blocks",
      tooltip: "Broadcast a message and wait.",
      helpUrl: "",
    },
    {
      type: "spike_motor_pair_move_for_seconds",
      message0: "move pair %1 %2 for %3 s steering %4 speed %5",
      args0: [
        { type: "field_dropdown", name: "LEFT_PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "RIGHT_PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "SECONDS", value: 1.5, min: 0, precision: 0.1 },
        { type: "field_number", name: "STEERING", value: 0, min: -100, max: 100, precision: 1 },
        { type: "field_number", name: "SPEED", value: 55, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Move a motor pair for a set amount of time.",
      helpUrl: "",
    },
    {
      type: "spike_motor_pair_start",
      message0: "start pair %1 %2 steering %3 speed %4",
      args0: [
        { type: "field_dropdown", name: "LEFT_PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "RIGHT_PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "STEERING", value: 0, min: -100, max: 100, precision: 1 },
        { type: "field_number", name: "SPEED", value: 55, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start a motor pair.",
      helpUrl: "",
    },
    {
      type: "spike_motor_pair_stop",
      message0: "stop pair %1 %2",
      args0: [
        { type: "field_dropdown", name: "LEFT_PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "RIGHT_PORT", options: PORT_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Stop a motor pair.",
      helpUrl: "",
    },
    {
      type: "spike_motor_run_for_seconds",
      message0: "run motor %1 for %2 s speed %3",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "SECONDS", value: 1, min: 0, precision: 0.1 },
        { type: "field_number", name: "SPEED", value: 60, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Run one motor for a set amount of time.",
      helpUrl: "",
    },
    {
      type: "spike_motor_start",
      message0: "%1 start motor %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "DIRECTION", options: MOTOR_DIRECTION_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Start one motor using its configured speed.",
      helpUrl: "",
    },
    {
      type: "spike_motor_stop",
      message0: "%1 stop motor",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Stop one motor.",
      helpUrl: "",
    },
    {
      type: "spike_motor_run_for_rotations",
      message0: "%1 run %2 for %3 rotations",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "DIRECTION", options: MOTOR_DIRECTION_OPTIONS },
        { type: "field_number", name: "ROTATIONS", value: 1, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Run a motor for a number of rotations.",
      helpUrl: "",
    },
    {
      type: "spike_motor_run_to_position",
      message0: "%1 go %2 to position %3",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "DIRECTION", options: MOTOR_POSITION_DIRECTION_OPTIONS },
        { type: "field_number", name: "POSITION", value: 0, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Move a motor to a target position.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_speed",
      message0: "%1 set speed to %2 %% ",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "SPEED", value: 75, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Set the default speed for a motor.",
      helpUrl: "",
    },
    {
      type: "spike_motor_position",
      message0: "%1 position",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_motor_blocks",
      tooltip: "Read a motor position.",
      helpUrl: "",
    },
    {
      type: "spike_motor_speed_value",
      message0: "%1 speed",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_motor_blocks",
      tooltip: "Read a motor speed.",
      helpUrl: "",
    },
    {
      type: "spike_motor_hold",
      message0: "%1 hold motor",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Hold a motor at its current position.",
      helpUrl: "",
    },
    {
      type: "spike_motor_go_to_relative_position",
      message0: "%1 go to relative position %2 at %3 %% speed",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "POSITION", value: 0, precision: 1 },
        { type: "field_number", name: "SPEED", value: 100, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Go to a saved relative position.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_relative_position",
      message0: "%1 set relative position to %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "POSITION", value: 0, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Reset the relative position value for a motor.",
      helpUrl: "",
    },
    {
      type: "spike_motor_relative_position",
      message0: "%1 relative position",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_motor_blocks",
      tooltip: "Read the motor's relative position.",
      helpUrl: "",
    },
    {
      type: "spike_motor_start_power",
      message0: "%1 start motor at %2 %% power",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "POWER", value: 100, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Start a motor using direct power.",
      helpUrl: "",
    },
    {
      type: "spike_motor_power_value",
      message0: "%1 power",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_motor_blocks",
      tooltip: "Read the current motor power.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_stop_method",
      message0: "%1 set motor to %2 at stop",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "STOP", options: MOTOR_STOP_METHOD_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Set what the motor should do when it stops.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_acceleration_profile",
      message0: "%1 set acceleration to %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "PROFILE", options: ACCELERATION_PROFILE_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Set the motor acceleration profile.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_deceleration_profile",
      message0: "%1 set deceleration to %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "PROFILE", options: ACCELERATION_PROFILE_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Set the motor deceleration profile.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_stall_detection",
      message0: "%1 turn stall detection %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "ENABLED", options: TOGGLE_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Enable or disable stall detection.",
      helpUrl: "",
    },
    {
      type: "spike_motor_start_speed",
      message0: "%1 start motor at %2 %% speed",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "SPEED", value: 60, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Start a motor at a specific speed.",
      helpUrl: "",
    },
    {
      type: "spike_motor_run_for_value_with_speed",
      message0: "%1 run for %2 %3 at %4 %% speed",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "VALUE", value: 1, precision: 0.1 },
        { type: "field_dropdown", name: "UNIT", options: MOTOR_VALUE_UNIT_OPTIONS },
        { type: "field_number", name: "SPEED", value: 60, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Run a motor for a value using a specific speed.",
      helpUrl: "",
    },
    {
      type: "spike_motor_set_degrees_counted",
      message0: "%1 set degrees counted to %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_number", name: "VALUE", value: 0, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_motor_blocks",
      tooltip: "Reset the degrees counted value.",
      helpUrl: "",
    },
    {
      type: "spike_motor_was_interrupted",
      message0: "%1 was the motor interrupted?",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: "Boolean",
      style: "spike_motor_blocks",
      tooltip: "Check whether the motor was interrupted.",
      helpUrl: "",
    },
    {
      type: "spike_move_for_rotations",
      message0: "move %1 for %2 rotations",
      args0: [
        { type: "field_dropdown", name: "DIRECTION", options: MOVE_DIRECTION_OPTIONS },
        { type: "field_number", name: "ROTATIONS", value: 10, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Move the active drive base for a number of rotations.",
      helpUrl: "",
    },
    {
      type: "spike_start_moving",
      message0: "start moving %1",
      args0: [{ type: "field_dropdown", name: "DIRECTION", options: MOVE_DIRECTION_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start the active drive base in a direction.",
      helpUrl: "",
    },
    {
      type: "spike_move_steering_for_rotations",
      message0: "move %1 for %2 rotations",
      args0: [
        { type: "field_dropdown", name: "STEERING", options: MOVE_STEERING_OPTIONS },
        { type: "field_number", name: "ROTATIONS", value: 10, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Move the drive base with a steering bias.",
      helpUrl: "",
    },
    {
      type: "spike_start_moving_steering",
      message0: "start moving %1",
      args0: [{ type: "field_dropdown", name: "STEERING", options: MOVE_STEERING_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start the drive base with a steering value.",
      helpUrl: "",
    },
    {
      type: "spike_set_move_speed",
      message0: "set movement speed to %1 %% ",
      args0: [{ type: "field_number", name: "SPEED", value: 50, min: -100, max: 100, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set the default speed for the drive base.",
      helpUrl: "",
    },
    {
      type: "spike_stop_moving",
      message0: "stop moving",
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Stop the active drive base.",
      helpUrl: "",
    },
    {
      type: "spike_set_movement_motors",
      message0: "set movement motors to %1",
      args0: [{ type: "field_dropdown", name: "PAIR", options: MOVEMENT_MOTOR_PAIR_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Choose the motor pair used by movement blocks.",
      helpUrl: "",
    },
    {
      type: "spike_set_motor_rotation_scale",
      message0: "set 1 motor rotation to %1 %2 moved",
      args0: [
        { type: "field_number", name: "DISTANCE", value: 17.5, min: 0, precision: 0.1 },
        { type: "field_dropdown", name: "UNIT", options: MOVEMENT_ROTATION_UNIT_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Store the motor rotation scale.",
      helpUrl: "",
    },
    {
      type: "spike_movement_move_distance_at_speed",
      message0: "move for %1 %2 at left %3 right %4 %% speed",
      args0: [
        { type: "field_number", name: "DISTANCE", value: 10, precision: 0.1 },
        { type: "field_dropdown", name: "UNIT", options: DISTANCE_UNIT_OPTIONS },
        { type: "field_number", name: "LEFT", value: 55, min: -100, max: 100, precision: 1 },
        { type: "field_number", name: "RIGHT", value: 55, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Move using separate left and right speeds.",
      helpUrl: "",
    },
    {
      type: "spike_movement_set_acceleration_profile",
      message0: "set movement acceleration to %1",
      args0: [{ type: "field_dropdown", name: "PROFILE", options: ACCELERATION_PROFILE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set the movement acceleration profile.",
      helpUrl: "",
    },
    {
      type: "spike_movement_set_acceleration_time",
      message0: "set acceleration to %1 seconds",
      args0: [{ type: "field_number", name: "SECONDS", value: 1, min: 0, precision: 0.1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set movement acceleration time.",
      helpUrl: "",
    },
    {
      type: "spike_movement_set_deceleration_time",
      message0: "set deceleration to %1 seconds",
      args0: [{ type: "field_number", name: "SECONDS", value: 1, min: 0, precision: 0.1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set movement deceleration time.",
      helpUrl: "",
    },
    {
      type: "spike_movement_set_max_power",
      message0: "set max power to %1 %% ",
      args0: [{ type: "field_number", name: "POWER", value: 100, min: 0, max: 100, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set the maximum movement power.",
      helpUrl: "",
    },
    {
      type: "spike_movement_set_stop_method",
      message0: "set movement motors to %1 at stop",
      args0: [{ type: "field_dropdown", name: "STOP", options: MOTOR_STOP_METHOD_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Set what the movement motors do when they stop.",
      helpUrl: "",
    },
    {
      type: "spike_movement_start_dual_power",
      message0: "start moving at %1 %2 %% power",
      args0: [
        { type: "field_number", name: "LEFT", value: 50, min: -100, max: 100, precision: 1 },
        { type: "field_number", name: "RIGHT", value: 50, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start moving with direct left and right power values.",
      helpUrl: "",
    },
    {
      type: "spike_movement_start_dual_speed",
      message0: "start moving at %1 %2 %% speed",
      args0: [
        { type: "field_number", name: "LEFT", value: 50, min: -100, max: 100, precision: 1 },
        { type: "field_number", name: "RIGHT", value: 50, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start moving with direct left and right speed values.",
      helpUrl: "",
    },
    {
      type: "spike_movement_start_steer_power",
      message0: "start moving %1 at %2 %% power",
      args0: [
        { type: "field_dropdown", name: "STEERING", options: MOVE_STEERING_OPTIONS },
        { type: "field_number", name: "POWER", value: 60, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start steering with power control.",
      helpUrl: "",
    },
    {
      type: "spike_movement_start_steer_speed",
      message0: "start moving %1 at %2 %% speed",
      args0: [
        { type: "field_dropdown", name: "STEERING", options: MOVE_STEERING_OPTIONS },
        { type: "field_number", name: "SPEED", value: 60, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Start steering with speed control.",
      helpUrl: "",
    },
    {
      type: "spike_movement_steer_distance_speed",
      message0: "move %1 for %2 %3 at %4 %% speed",
      args0: [
        { type: "field_dropdown", name: "STEERING", options: MOVE_STEERING_OPTIONS },
        { type: "field_number", name: "DISTANCE", value: 10, precision: 0.1 },
        { type: "field_dropdown", name: "UNIT", options: DISTANCE_UNIT_OPTIONS },
        { type: "field_number", name: "SPEED", value: 55, min: -100, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_movement_blocks",
      tooltip: "Move a steering arc at a specific speed.",
      helpUrl: "",
    },
    {
      type: "spike_movement_was_interrupted",
      message0: "was movement interrupted?",
      output: "Boolean",
      style: "spike_movement_blocks",
      tooltip: "Check whether the last movement was interrupted.",
      helpUrl: "",
    },
    {
      type: "spike_status_light",
      message0: "set status light %1",
      args0: [{ type: "field_dropdown", name: "COLOR", options: COLOR_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Set the hub status light.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_on_for_seconds",
      message0: "turn on %1 for %2 seconds",
      args0: [
        { type: "field_dropdown", name: "IMAGE", options: MATRIX_IMAGE_OPTIONS },
        { type: "field_number", name: "SECONDS", value: 2, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Turn on a light matrix image for a duration.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_show_image",
      message0: "turn on %1",
      args0: [{ type: "field_dropdown", name: "IMAGE", options: MATRIX_IMAGE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Turn on a light matrix image.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_write",
      message0: "write %1",
      args0: [{ type: "input_value", name: "TEXT" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Write text on the light matrix.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_off",
      message0: "turn off pixels",
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Turn off all pixels.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_set_brightness",
      message0: "set pixel brightness to %1 %% ",
      args0: [{ type: "field_number", name: "BRIGHTNESS", value: 75, min: 0, max: 100, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Set the light matrix brightness.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_set_pixel",
      message0: "set pixel at %1 , %2 to %3 %%",
      args0: [
        { type: "field_number", name: "X", value: 1, min: 1, max: 5, precision: 1 },
        { type: "field_number", name: "Y", value: 1, min: 1, max: 5, precision: 1 },
        { type: "field_number", name: "BRIGHTNESS", value: 100, min: 0, max: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Set a single light matrix pixel.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_rotate",
      message0: "rotate %1",
      args0: [{ type: "field_dropdown", name: "DIRECTION", options: MOTOR_DIRECTION_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Rotate the light matrix orientation.",
      helpUrl: "",
    },
    {
      type: "spike_light_matrix_set_orientation",
      message0: "set orientation to %1",
      args0: [{ type: "field_dropdown", name: "ORIENTATION", options: LIGHT_ORIENTATION_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Set the light matrix orientation.",
      helpUrl: "",
    },
    {
      type: "spike_power_button_light",
      message0: "set Power Button light to %1",
      args0: [{ type: "field_dropdown", name: "COLOR", options: POWER_LIGHT_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Set the hub power button light.",
      helpUrl: "",
    },
    {
      type: "spike_port_light_up",
      message0: "%1 light up %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "PATTERN", options: PORT_LIGHT_PATTERN_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_light_blocks",
      tooltip: "Light up a smart port device.",
      helpUrl: "",
    },
    {
      type: "spike_display_text",
      message0: "write %1",
      args0: [{ type: "input_value", name: "TEXT" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Show text on the display extension.",
      helpUrl: "",
    },
    {
      type: "spike_display_image",
      message0: "set image to %1",
      args0: [{ type: "field_dropdown", name: "IMAGE", options: DISPLAY_IMAGE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Show a preset display image.",
      helpUrl: "",
    },
    {
      type: "spike_display_clear",
      message0: "clear display",
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Clear the display panel.",
      helpUrl: "",
    },
    {
      type: "spike_display_write_for_seconds",
      message0: "write %1 for %2 seconds",
      args0: [
        { type: "input_value", name: "TEXT" },
        { type: "field_number", name: "SECONDS", value: 2, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Write display text for a duration.",
      helpUrl: "",
    },
    {
      type: "spike_display_set_image_for_seconds",
      message0: "set image to %1 for %2 seconds",
      args0: [
        { type: "field_dropdown", name: "IMAGE", options: DISPLAY_IMAGE_OPTIONS },
        { type: "field_number", name: "SECONDS", value: 2, min: 0, precision: 0.1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Show a display image for a duration.",
      helpUrl: "",
    },
    {
      type: "spike_display_next_image",
      message0: "next image",
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Advance to the next display image.",
      helpUrl: "",
    },
    {
      type: "spike_display_show_mode",
      message0: "show display %1",
      args0: [{ type: "field_dropdown", name: "MODE", options: DISPLAY_MODE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Show the display monitor in a given mode.",
      helpUrl: "",
    },
    {
      type: "spike_display_hide",
      message0: "hide display",
      previousStatement: null,
      nextStatement: null,
      style: "spike_display_blocks",
      tooltip: "Hide the display monitor.",
      helpUrl: "",
    },
    {
      type: "spike_play_sound_until_done",
      message0: "play sound %1 until done",
      args0: [{ type: "field_dropdown", name: "SOUND", options: SOUND_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Play a sound and wait for it to finish.",
      helpUrl: "",
    },
    {
      type: "spike_start_sound",
      message0: "start sound %1",
      args0: [{ type: "field_dropdown", name: "SOUND", options: SOUND_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Start playing a sound.",
      helpUrl: "",
    },
    {
      type: "spike_speaker_beep",
      message0: "play beep %1 for %2 seconds",
      args0: [
        { type: "field_number", name: "FREQUENCY", value: 60, min: 40, max: 5000, precision: 1 },
        { type: "field_number", name: "SECONDS", value: 0.2, min: 0, precision: 0.05 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Play a beep on the hub speaker.",
      helpUrl: "",
    },
    {
      type: "spike_start_beep",
      message0: "start playing beep %1",
      args0: [{ type: "field_number", name: "FREQUENCY", value: 60, min: 40, max: 5000, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Start a continuous beep.",
      helpUrl: "",
    },
    {
      type: "spike_stop_all_sounds",
      message0: "stop all sounds",
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Stop all sounds.",
      helpUrl: "",
    },
    {
      type: "spike_change_sound_effect",
      message0: "change %1 effect by %2",
      args0: [
        { type: "field_dropdown", name: "EFFECT", options: SOUND_EFFECT_OPTIONS },
        { type: "field_number", name: "AMOUNT", value: 10, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Adjust a sound effect.",
      helpUrl: "",
    },
    {
      type: "spike_set_sound_effect",
      message0: "set %1 effect to %2",
      args0: [
        { type: "field_dropdown", name: "EFFECT", options: SOUND_EFFECT_OPTIONS },
        { type: "field_number", name: "AMOUNT", value: 100, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Set a sound effect value.",
      helpUrl: "",
    },
    {
      type: "spike_clear_sound_effects",
      message0: "clear sound effects",
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Clear sound effects.",
      helpUrl: "",
    },
    {
      type: "spike_change_volume_by",
      message0: "change volume by %1",
      args0: [{ type: "field_number", name: "AMOUNT", value: -10, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Change the speaker volume.",
      helpUrl: "",
    },
    {
      type: "spike_set_volume",
      message0: "set volume to %1 %% ",
      args0: [{ type: "field_number", name: "AMOUNT", value: 100, min: 0, max: 100, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sound_blocks",
      tooltip: "Set the speaker volume.",
      helpUrl: "",
    },
    {
      type: "spike_volume",
      message0: "volume",
      output: null,
      style: "spike_sound_blocks",
      tooltip: "Read the speaker volume.",
      helpUrl: "",
    },
    {
      type: "spike_music_set_tempo",
      message0: "set tempo to %1",
      args0: [{ type: "field_number", name: "BPM", value: 60, min: 40, max: 240, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Set the music tempo.",
      helpUrl: "",
    },
    {
      type: "spike_music_play_note",
      message0: "play note %1 for %2 beats",
      args0: [
        { type: "field_dropdown", name: "NOTE", options: NOTE_OPTIONS },
        { type: "field_number", name: "BEATS", value: 0.25, min: 0, precision: 0.25 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Play a musical note.",
      helpUrl: "",
    },
    {
      type: "spike_music_stop",
      message0: "stop music",
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Stop the music player.",
      helpUrl: "",
    },
    {
      type: "spike_music_change_tempo",
      message0: "change tempo by %1",
      args0: [{ type: "field_number", name: "BPM", value: 20, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Change the music tempo.",
      helpUrl: "",
    },
    {
      type: "spike_music_play_drum",
      message0: "play drum %1 for %2 beats",
      args0: [
        { type: "field_dropdown", name: "DRUM", options: DRUM_OPTIONS },
        { type: "field_number", name: "BEATS", value: 0.25, min: 0, precision: 0.25 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Play a drum hit.",
      helpUrl: "",
    },
    {
      type: "spike_music_rest",
      message0: "rest for %1 beats",
      args0: [{ type: "field_number", name: "BEATS", value: 0.25, min: 0, precision: 0.25 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Rest for a number of beats.",
      helpUrl: "",
    },
    {
      type: "spike_music_set_instrument",
      message0: "set instrument to %1",
      args0: [{ type: "field_dropdown", name: "INSTRUMENT", options: INSTRUMENT_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_music_blocks",
      tooltip: "Set the current instrument.",
      helpUrl: "",
    },
    {
      type: "spike_music_tempo_value",
      message0: "tempo",
      output: null,
      style: "spike_music_blocks",
      tooltip: "Read the current tempo.",
      helpUrl: "",
    },
    {
      type: "spike_wait_seconds",
      message0: "wait %1 seconds",
      args0: [{ type: "field_number", name: "SECONDS", value: 1, min: 0, precision: 0.1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Pause the program for a number of seconds.",
      helpUrl: "",
    },
    {
      type: "spike_print",
      message0: "print %1",
      args0: [{ type: "input_value", name: "VALUE" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Print to the runtime console.",
      helpUrl: "",
    },
    {
      type: "spike_repeat_times",
      message0: "repeat %1",
      args0: [{ type: "field_number", name: "TIMES", value: 10, min: 0, precision: 1 }],
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Repeat a stack of blocks.",
      helpUrl: "",
    },
    {
      type: "spike_forever",
      message0: "forever",
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      previousStatement: null,
      style: "spike_control_blocks",
      tooltip: "Repeat a stack forever.",
      helpUrl: "",
    },
    {
      type: "spike_if",
      message0: "if %1 then",
      args0: [{ type: "input_value", name: "CONDITION", check: "Boolean" }],
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Run a stack if a condition is true.",
      helpUrl: "",
    },
    {
      type: "spike_if_else",
      message0: "if %1 then",
      args0: [{ type: "input_value", name: "CONDITION", check: "Boolean" }],
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      message2: "else",
      message3: "%1",
      args3: [{ type: "input_statement", name: "ELSE" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Run one of two stacks based on a condition.",
      helpUrl: "",
    },
    {
      type: "spike_wait_until",
      message0: "wait until %1",
      args0: [{ type: "input_value", name: "CONDITION", check: "Boolean" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Pause until a condition becomes true.",
      helpUrl: "",
    },
    {
      type: "spike_repeat_until",
      message0: "repeat until %1",
      args0: [{ type: "input_value", name: "CONDITION", check: "Boolean" }],
      message1: "%1",
      args1: [{ type: "input_statement", name: "DO" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Repeat a stack until a condition becomes true.",
      helpUrl: "",
    },
    {
      type: "spike_stop_other_stacks",
      message0: "stop other stacks",
      previousStatement: null,
      nextStatement: null,
      style: "spike_control_blocks",
      tooltip: "Stop other running stacks.",
      helpUrl: "",
    },
    {
      type: "spike_stop",
      message0: "stop %1",
      args0: [{ type: "field_dropdown", name: "TARGET", options: [["all", "all"]] }],
      previousStatement: null,
      style: "spike_control_blocks",
      tooltip: "Stop execution.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_is_color",
      message0: "%1 is color %2 ?",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "COLOR", options: SENSOR_COLOR_OPTIONS },
      ],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when the color sensor sees a given color.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_color",
      message0: "%1 color",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read the detected color from a color sensor.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_reflection_compare",
      message0: "%1 reflection %2 %3 %% ?",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "COMPARE", options: SENSOR_COMPARE_OPTIONS },
        { type: "field_number", name: "VALUE", value: 50, min: 0, max: 100, precision: 1 },
      ],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "Compare reflected light from a color sensor.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_reflected",
      message0: "%1 reflected light",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read reflected light from a color sensor.",
      helpUrl: "",
    },
    {
      type: "spike_force_sensor_state",
      message0: "%1 is pressed ?",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when the force sensor is pressed.",
      helpUrl: "",
    },
    {
      type: "spike_force_sensor_pressed",
      message0: "%1 is pressed ?",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when the force sensor is pressed.",
      helpUrl: "",
    },
    {
      type: "spike_force_sensor_percentage",
      message0: "%1 pressure in %",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read force as a percentage.",
      helpUrl: "",
    },
    {
      type: "spike_distance_sensor_compare",
      message0: "%1 is %2 %3 %% ?",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "COMPARE", options: DISTANCE_COMPARE_OPTIONS },
        { type: "field_number", name: "DISTANCE", value: 15, min: 0, precision: 1 },
      ],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "Compare distance sensor input.",
      helpUrl: "",
    },
    {
      type: "spike_distance_sensor_distance",
      message0: "%1 distance in %2",
      args0: [
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
        { type: "field_dropdown", name: "UNIT", options: [["%", "percent"], ["cm", "cm"]] },
      ],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read distance from a distance sensor.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_is_tilted",
      message0: "Is tilted %1 ?",
      args0: [{ type: "field_dropdown", name: "DIRECTION", options: TILT_DIRECTION_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when the hub is tilted in a direction.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_face_up",
      message0: "is %1 up?",
      args0: [{ type: "field_dropdown", name: "FACE", options: FACE_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when a hub face is facing up.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_is_shaken",
      message0: "is shaken ?",
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when the hub is shaken.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_tilt_angle",
      message0: "%1 angle",
      args0: [{ type: "field_dropdown", name: "AXIS", options: AXIS_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read a tilt angle from the motion sensor.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_set_yaw_angle",
      message0: "set yaw angle to %1",
      args0: [{ type: "field_number", name: "ANGLE", value: 0, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sensor_blocks",
      tooltip: "Set the yaw angle reference.",
      helpUrl: "",
    },
    {
      type: "spike_button_is_pressed",
      message0: "is %1 button pressed ?",
      args0: [{ type: "field_dropdown", name: "BUTTON", options: BUTTON_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "True when a hub button is pressed.",
      helpUrl: "",
    },
    {
      type: "spike_timer_value",
      message0: "timer",
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read the timer in seconds.",
      helpUrl: "",
    },
    {
      type: "spike_timer_reset",
      message0: "reset timer",
      previousStatement: null,
      nextStatement: null,
      style: "spike_sensor_blocks",
      tooltip: "Reset the timer.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_acceleration",
      message0: "acceleration %1",
      args0: [{ type: "field_dropdown", name: "AXIS", options: MOTION_AXIS_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read motion sensor acceleration.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_angular_velocity",
      message0: "angular velocity %1",
      args0: [{ type: "field_dropdown", name: "AXIS", options: MOTION_AXIS_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read motion sensor angular velocity.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_color_number",
      message0: "%1 colour number",
      args0: [{ type: "field_dropdown", name: "PORT", options: PORT_OPTIONS }],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read the detected colour as a number.",
      helpUrl: "",
    },
    {
      type: "spike_color_sensor_raw_channel",
      message0: "%2 raw %1",
      args0: [
        { type: "field_dropdown", name: "CHANNEL", options: COLOR_CHANNEL_OPTIONS },
        { type: "field_dropdown", name: "PORT", options: PORT_OPTIONS },
      ],
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read a raw RGB channel from the color sensor.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_orientation",
      message0: "orientation",
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read the hub orientation.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_gesture",
      message0: "gesture",
      output: null,
      style: "spike_sensor_blocks",
      tooltip: "Read the current hub gesture.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_set_orientation",
      message0: "set yaw axis to %1",
      args0: [{ type: "field_dropdown", name: "UP", options: FACE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_sensor_blocks",
      tooltip: "Set the sensor orientation reference.",
      helpUrl: "",
    },
    {
      type: "spike_motion_sensor_motion",
      message0: "is %1 ?",
      args0: [{ type: "field_dropdown", name: "MOTION", options: GESTURE_OPTIONS }],
      output: "Boolean",
      style: "spike_sensor_blocks",
      tooltip: "Check whether the hub reports a gesture.",
      helpUrl: "",
    },
    {
      type: "spike_number_between",
      message0: "is %1 in between %2 and %3 ?",
      args0: [
        { type: "input_value", name: "VALUE" },
        { type: "input_value", name: "LOWER" },
        { type: "input_value", name: "UPPER" },
      ],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Check whether a number is between two values.",
      helpUrl: "",
    },
    {
      type: "spike_text_contains",
      message0: "%1 contains %2 ?",
      args0: [
        { type: "input_value", name: "TEXT" },
        { type: "input_value", name: "SUBTEXT" },
      ],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Check whether a text contains another.",
      helpUrl: "",
    },
    {
      type: "spike_operator_random",
      message0: "pick random %1 to %2",
      args0: [
        { type: "input_value", name: "FROM", check: "Number" },
        { type: "input_value", name: "TO", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Pick a random integer between two values.",
      helpUrl: "",
    },
    {
      type: "spike_operator_add",
      message0: "%1 + %2",
      args0: [
        { type: "input_value", name: "A", check: "Number" },
        { type: "input_value", name: "B", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Add two numbers.",
      helpUrl: "",
    },
    {
      type: "spike_operator_subtract",
      message0: "%1 - %2",
      args0: [
        { type: "input_value", name: "A", check: "Number" },
        { type: "input_value", name: "B", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Subtract two numbers.",
      helpUrl: "",
    },
    {
      type: "spike_operator_multiply",
      message0: "%1 * %2",
      args0: [
        { type: "input_value", name: "A", check: "Number" },
        { type: "input_value", name: "B", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Multiply two numbers.",
      helpUrl: "",
    },
    {
      type: "spike_operator_divide",
      message0: "%1 / %2",
      args0: [
        { type: "input_value", name: "A", check: "Number" },
        { type: "input_value", name: "B", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Divide two numbers.",
      helpUrl: "",
    },
    {
      type: "spike_operator_compare",
      message0: "%1 %2 %3",
      args0: [
        { type: "input_value", name: "LEFT" },
        { type: "field_dropdown", name: "OPERATOR", options: [["<", "<"], ["=", "="], [">", ">"]] },
        { type: "input_value", name: "RIGHT" },
      ],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Compare two values.",
      helpUrl: "",
    },
    {
      type: "spike_operator_and",
      message0: "%1 and %2",
      args0: [
        { type: "input_value", name: "A", check: "Boolean" },
        { type: "input_value", name: "B", check: "Boolean" },
      ],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "True when both conditions are true.",
      helpUrl: "",
    },
    {
      type: "spike_operator_or",
      message0: "%1 or %2",
      args0: [
        { type: "input_value", name: "A", check: "Boolean" },
        { type: "input_value", name: "B", check: "Boolean" },
      ],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "True when either condition is true.",
      helpUrl: "",
    },
    {
      type: "spike_operator_not",
      message0: "not %1",
      args0: [{ type: "input_value", name: "VALUE", check: "Boolean" }],
      output: "Boolean",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Invert a Boolean value.",
      helpUrl: "",
    },
    {
      type: "spike_text_join",
      message0: "join %1 %2",
      args0: [
        { type: "input_value", name: "A" },
        { type: "input_value", name: "B" },
      ],
      output: "String",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Join two text values.",
      helpUrl: "",
    },
    {
      type: "spike_text_letter_of",
      message0: "letter %1 of %2",
      args0: [
        { type: "input_value", name: "INDEX", check: "Number" },
        { type: "input_value", name: "TEXT" },
      ],
      output: "String",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Get one letter from text.",
      helpUrl: "",
    },
    {
      type: "spike_text_length",
      message0: "length of %1",
      args0: [{ type: "input_value", name: "TEXT" }],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Read text length.",
      helpUrl: "",
    },
    {
      type: "spike_operator_mod",
      message0: "%1 mod %2",
      args0: [
        { type: "input_value", name: "A", check: "Number" },
        { type: "input_value", name: "B", check: "Number" },
      ],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Remainder after division.",
      helpUrl: "",
    },
    {
      type: "spike_operator_round",
      message0: "round %1",
      args0: [{ type: "input_value", name: "VALUE", check: "Number" }],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Round a number.",
      helpUrl: "",
    },
    {
      type: "spike_operator_abs",
      message0: "abs of %1",
      args0: [{ type: "input_value", name: "VALUE", check: "Number" }],
      output: "Number",
      inputsInline: true,
      style: "spike_operator_blocks",
      tooltip: "Absolute value.",
      helpUrl: "",
    },
    {
      type: "spike_weather_set_location",
      message0: "set location to %1",
      args0: [{ type: "input_value", name: "TEXT" }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_weather_blocks",
      tooltip: "Set the weather location.",
      helpUrl: "",
    },
    {
      type: "spike_weather_location",
      message0: "location",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the weather location.",
      helpUrl: "",
    },
    {
      type: "spike_weather_temperature",
      message0: "temperature in °C",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast temperature.",
      helpUrl: "",
    },
    {
      type: "spike_weather_precipitation",
      message0: "precipitation in mm",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast precipitation.",
      helpUrl: "",
    },
    {
      type: "spike_weather_pressure",
      message0: "air pressure in hPa",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast pressure.",
      helpUrl: "",
    },
    {
      type: "spike_weather_wind_speed",
      message0: "wind speed in m/s",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast wind speed.",
      helpUrl: "",
    },
    {
      type: "spike_weather_wind_direction",
      message0: "wind direction",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast wind direction.",
      helpUrl: "",
    },
    {
      type: "spike_weather_change_time",
      message0: "change forecast by %1 hours",
      args0: [{ type: "field_number", name: "HOURS", value: 1, precision: 1 }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_weather_blocks",
      tooltip: "Change the forecast time offset.",
      helpUrl: "",
    },
    {
      type: "spike_weather_reset_time",
      message0: "set forecast to now",
      previousStatement: null,
      nextStatement: null,
      style: "spike_weather_blocks",
      tooltip: "Reset the forecast time offset.",
      helpUrl: "",
    },
    {
      type: "spike_weather_set_forecast",
      message0: "set forecast to %1 at %2 o'clock",
      args0: [
        { type: "field_dropdown", name: "DAY", options: WEATHER_FORECAST_DAY_OPTIONS },
        { type: "field_number", name: "HOUR", value: 12, min: 0, max: 23, precision: 1 },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_weather_blocks",
      tooltip: "Set a forecast day and hour.",
      helpUrl: "",
    },
    {
      type: "spike_weather_time_offset",
      message0: "forecast time",
      output: null,
      style: "spike_weather_blocks",
      tooltip: "Read the forecast time offset.",
      helpUrl: "",
    },
    {
      type: "spike_weather_is_condition",
      message0: "is %1 ?",
      args0: [{ type: "field_dropdown", name: "CONDITION", options: WEATHER_STATE_OPTIONS }],
      output: "Boolean",
      style: "spike_weather_blocks",
      tooltip: "Check the current weather condition.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_plot",
      message0: "plot %1 to %2",
      args0: [
        { type: "input_value", name: "VALUE" },
        { type: "field_dropdown", name: "COLOR", options: LINE_GRAPH_COLOR_OPTIONS },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Plot a value in the line graph preview.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_show",
      message0: "show line graph %1",
      args0: [{ type: "field_dropdown", name: "MODE", options: DISPLAY_MODE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Show the line graph monitor.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_hide",
      message0: "hide line graph",
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Hide the line graph monitor.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_clear",
      message0: "clear line graph",
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Clear all line graph data.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_clear_color",
      message0: "clear %1",
      args0: [{ type: "field_dropdown", name: "COLOR", options: LINE_GRAPH_COLOR_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Clear one line graph series.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_get_value",
      message0: "%1 value of %2",
      args0: [
        { type: "field_dropdown", name: "VALUE_TYPE", options: LINE_GRAPH_VALUE_OPTIONS },
        { type: "field_dropdown", name: "COLOR", options: LINE_GRAPH_COLOR_OPTIONS },
      ],
      output: null,
      style: "spike_graph_blocks",
      tooltip: "Read a line graph series value.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_reset_timer",
      message0: "reset line graph time",
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Reset the line graph timer.",
      helpUrl: "",
    },
    {
      type: "spike_line_graph_timer_value",
      message0: "line graph timer",
      output: null,
      style: "spike_graph_blocks",
      tooltip: "Read the line graph timer.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_show",
      message0: "show bar graph %1",
      args0: [{ type: "field_dropdown", name: "MODE", options: DISPLAY_MODE_OPTIONS }],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Show the bar graph preview with a value.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_set_value",
      message0: "set %1 value to %2",
      args0: [
        { type: "field_dropdown", name: "COLOR", options: BAR_GRAPH_COLOR_OPTIONS },
        { type: "input_value", name: "VALUE" },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Set a bar graph value.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_change_value",
      message0: "change %1 value by %2",
      args0: [
        { type: "field_dropdown", name: "COLOR", options: BAR_GRAPH_COLOR_OPTIONS },
        { type: "input_value", name: "VALUE" },
      ],
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Change a bar graph value.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_get_value",
      message0: "%1 value",
      args0: [{ type: "field_dropdown", name: "COLOR", options: BAR_GRAPH_COLOR_OPTIONS }],
      output: null,
      style: "spike_graph_blocks",
      tooltip: "Read a bar graph value.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_hide",
      message0: "hide bar graph",
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Hide the bar graph monitor.",
      helpUrl: "",
    },
    {
      type: "spike_bar_graph_clear",
      message0: "clear bar graph",
      previousStatement: null,
      nextStatement: null,
      style: "spike_graph_blocks",
      tooltip: "Clear the bar graph monitor.",
      helpUrl: "",
    },
  ]);
  registerMyBlockDefinitions();
  installSpikeBlockIcons();

  pythonGenerator.forBlock[SPIKE_MY_BLOCK_DEFINITION] = (block, generator) => {
    const spec = normalizeMyBlockSpec(block.saveExtraState?.());
    const argumentsList = spec.parts.filter((part) => part.kind !== "label");
    const explicitParameters = argumentsList.map(myBlockArgumentName);
    const parameters = generator.pycollabAsyncRuntime_
      ? ["_spike_context", ...explicitParameters].join(", ")
      : explicitParameters.join(", ");
    const nextBlock = block.getNextBlock();
    const generatedBody = nextBlock ? generator.blockToCode(nextBlock) : "";
    const rawBodyCode = Array.isArray(generatedBody) ? generatedBody[0] : generatedBody;
    const bodyCode = generator.pycollabAsyncRuntime_
      ? lowerSpikeStackCodeToAsync(rawBodyCode)
      : rawBodyCode;
    const bodyLines = bodyCode
      ? String(bodyCode)
          .split("\n")
          .filter((line, index, lines) => line || index < lines.length - 1)
      : ["pass"];
    if (generator.pycollabAsyncRuntime_) {
      bodyLines.unshift("_spike_check(_spike_context)");
      const globalDeclaration = formatPythonGlobalDeclaration(
        generator,
        explicitParameters,
      );
      if (globalDeclaration) bodyLines.unshift(globalDeclaration);
      bodyLines.push("_spike_check(_spike_context)");
    }
    const body = `${bodyLines.map((line) => `${generator.INDENT}${line}`).join("\n")}\n`;
    const asyncPrefix = generator.pycollabAsyncRuntime_ ? "async " : "";
    generator.definitions_[`my_block_${spec.procedureId}`] =
      `${asyncPrefix}def ${myBlockPythonName(spec)}(${parameters}):\n${body}`;
    return null;
  };

  pythonGenerator.forBlock[SPIKE_MY_BLOCK_CALL] = (block, generator) => {
    const spec = normalizeMyBlockSpec(block.saveExtraState?.());
    const values = spec.parts
      .filter((part) => part.kind !== "label")
      .map((part) =>
        generator.valueToCode(block, `ARG_${part.id}`, Order.NONE) || (part.kind === "boolean" ? "False" : "0"),
      );
    const argumentsList = generator.pycollabAsyncRuntime_
      ? ["_spike_context", ...values]
      : values;
    const awaitPrefix = generator.pycollabAsyncRuntime_ ? "await " : "";
    return `${awaitPrefix}${myBlockPythonName(spec)}(${argumentsList.join(", ")})\n`;
  };

  pythonGenerator.forBlock[SPIKE_MY_BLOCK_ARGUMENT] = (block) => {
    if (!block.getParent?.()) return "";
    const argument = block.myBlockArgument_ || {};
    return [myBlockArgumentName(argument, 0), Order.ATOMIC];
  };

  pythonGenerator.forBlock.spike_list_variable = (block, generator) => [
    generator.getVariableName(block.getFieldValue("LIST")),
    Order.ATOMIC,
  ];

  pythonGenerator.forBlock.spike_when_started = (block, generator) => {
    const nextBlock = block.getNextBlock?.();
    return nextBlock ? generator.blockToCode(nextBlock) : "";
  };

  pythonGenerator.forBlock.spike_when_color_is = (block, generator) =>
    spikeStatement(
      generator,
      `if color_sensor.color(${spikePort(block.getFieldValue("PORT"))}) == ${spikeColor(block.getFieldValue("COLOR"))}:\n${getBlockStackCode(block, generator)}`,
    );

  pythonGenerator.forBlock.spike_when_force_sensor = (block, generator) => {
    const condition =
      block.getFieldValue("STATE") === "released"
        ? `not force_sensor.pressed(${spikePort(block.getFieldValue("PORT"))})`
        : `force_sensor.pressed(${spikePort(block.getFieldValue("PORT"))})`;
    return spikeStatement(generator, `if ${condition}:\n${getBlockStackCode(block, generator)}`);
  };

  pythonGenerator.forBlock.spike_when_distance_sensor = (block, generator) => {
    const compare = block.getFieldValue("COMPARE") === "farther" ? ">" : "<";
    return spikeStatement(
      generator,
      `if (distance_sensor.distance(${spikePort(block.getFieldValue("PORT"))}) / 10) ${compare} ${getNumberField(block, "DISTANCE", 8)}:\n${getBlockStackCode(block, generator)}`,
    );
  };

  pythonGenerator.forBlock.spike_when_tilted = (block, generator) =>
    spikeStatement(
      generator,
      `if spike_motion_is_tilted(${quote(block.getFieldValue("DIRECTION"))}):\n${getBlockStackCode(block, generator)}`,
    );

  pythonGenerator.forBlock.spike_when_face_up = (block, generator) =>
    spikeStatement(
      generator,
      `if motion_sensor.up_face() == ${spikeMotionFace(block.getFieldValue("FACE"))}:\n${getBlockStackCode(block, generator)}`,
    );

  pythonGenerator.forBlock.spike_when_shaken = (block, generator) =>
    spikeStatement(generator, `if motion_sensor.gesture() == motion_sensor.SHAKEN:\n${getBlockStackCode(block, generator)}`);

  pythonGenerator.forBlock.spike_when_button = (block, generator) => {
    const condition =
      block.getFieldValue("STATE") === "released"
        ? `not button.pressed(${spikeButton(block.getFieldValue("BUTTON"))})`
        : `button.pressed(${spikeButton(block.getFieldValue("BUTTON"))})`;
    return spikeStatement(generator, `if ${condition}:\n${getBlockStackCode(block, generator)}`);
  };

  pythonGenerator.forBlock.spike_when_timer_greater = (block, generator) =>
    spikeStatement(
      generator,
      `if (timer.now() / 1000) > ${getNumberField(block, "SECONDS", 10)}:\n${getBlockStackCode(block, generator)}`,
    );

  pythonGenerator.forBlock.spike_when_condition = (block, generator) => {
    const condition = getValueCode(generator, block, "CONDITION", "False");
    return spikeStatement(generator, `if ${condition}:\n${getBlockStackCode(block, generator)}`);
  };

  pythonGenerator.forBlock.spike_when_receive = (block, generator) =>
    spikeStatement(
      generator,
      `if spike_received(${quote(block.getFieldValue("MESSAGE"))}):\n${getBlockStackCode(block, generator)}`,
    );

  pythonGenerator.forBlock.spike_broadcast = (block, generator) =>
    spikeStatement(generator, `spike_broadcast(${quote(block.getFieldValue("MESSAGE"))})\n`);

  pythonGenerator.forBlock.spike_broadcast_wait = (block, generator) => {
    const message = String(block.getFieldValue("MESSAGE") || "message1");
    if (!generator.pycollabAsyncRuntime_) {
      return spikeStatement(
        generator,
        `spike_broadcast(${quote(message)})\nspike_wait_for_seconds(0.1)\n`,
      );
    }
    const receiverIds = generator.pycollabBroadcastReceivers_?.get(message) || [];
    return spikeStatement(
      generator,
      `await spike_broadcast_and_wait(_spike_context, ${quote(message)}, ${JSON.stringify(receiverIds)})\n`,
    );
  };

  pythonGenerator.forBlock.spike_motor_pair_move_for_seconds = (block, generator) => {
    const [leftPort, rightPort] = spikeMotorPairPorts(block);
    return spikeFiniteMotorStatement(
      generator,
      [leftPort, rightPort],
      `motor_pair.move_for_time(motor_pair.PAIR_1, ${Math.trunc(getNumberField(block, "SECONDS") * 1000)}, ${getNumberField(block, "STEERING")}, velocity=_spike_velocity(${getNumberField(block, "SPEED")}))`,
      `spike_pair_motors(${leftPort}, ${rightPort})\n`,
    );
  };

  pythonGenerator.forBlock.spike_motor_pair_start = (block, generator) => {
    const [leftPort, rightPort] = spikeMotorPairPorts(block);
    return spikeContinuousActuatorStatement(
      generator,
      `spike_pair_motors(${leftPort}, ${rightPort})\nmotor_pair.move(motor_pair.PAIR_1, ${getNumberField(block, "STEERING")}, velocity=_spike_velocity(${getNumberField(block, "SPEED")}))\nspike_mark_motors_active(${leftPort}, ${rightPort})\n`,
    );
  };

  pythonGenerator.forBlock.spike_motor_pair_stop = (block, generator) => {
    const [leftPort, rightPort] = spikeMotorPairPorts(block);
    return spikeStatement(
      generator,
      `spike_pair_motors(${leftPort}, ${rightPort})\nmotor_pair.stop(motor_pair.PAIR_1)\nspike_mark_motors_stopped(${leftPort}, ${rightPort})\n`,
    );
  };

  pythonGenerator.forBlock.spike_motor_run_for_seconds = (block, generator) => {
    const motorPort = spikePort(block.getFieldValue("PORT"));
    return spikeFiniteMotorStatement(
      generator,
      [motorPort],
      `motor.run_for_time(${motorPort}, ${Math.trunc(getNumberField(block, "SECONDS") * 1000)}, _spike_velocity(${getNumberField(block, "SPEED")}))`,
    );
  };

  pythonGenerator.forBlock.spike_motor_start = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `motor.run(${spikePort(block.getFieldValue("PORT"))}, spike_signed_speed(${quote(block.getFieldValue("DIRECTION"))}, ${ensureCompactMotorSetup(generator, block.getFieldValue("PORT"))}))\nspike_mark_motors_active(${spikePort(block.getFieldValue("PORT"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_stop = (block, generator) =>
    spikeStatement(generator, `spike_motor_stop(${spikePort(block.getFieldValue("PORT"))})\n`);

  pythonGenerator.forBlock.spike_motor_run_for_rotations = (block, generator) => {
    const motorPort = spikePort(block.getFieldValue("PORT"));
    const motorSpeed = ensureCompactMotorSetup(generator, block.getFieldValue("PORT"));
    return spikeFiniteMotorStatement(
      generator,
      [motorPort],
      `motor.run_for_degrees(${motorPort}, ${Math.trunc(getNumberField(block, "ROTATIONS") * 360)}, ${block.getFieldValue("DIRECTION") === "counterclockwise" ? "-" : ""}${motorSpeed})`,
      "",
      false,
    );
  };

  pythonGenerator.forBlock.spike_motor_run_to_position = (block, generator) => {
    const motorPort = spikePort(block.getFieldValue("PORT"));
    return spikeFiniteMotorStatement(
      generator,
      [motorPort],
      `motor.run_to_absolute_position(${motorPort}, ${getNumberField(block, "POSITION")}, ${ensureCompactMotorSetup(generator, block.getFieldValue("PORT"))}, direction=${spikeMotorDirection(block.getFieldValue("DIRECTION"))})`,
      "",
      false,
    );
  };

  pythonGenerator.forBlock.spike_motor_set_speed = (block, generator) =>
    `${ensureCompactMotorSetup(generator, block.getFieldValue("PORT"))} = ${Math.trunc(getNumberField(block, "SPEED") * 10)}\n`;

  pythonGenerator.forBlock.spike_motor_position = (block, generator) =>
    spikeExpression(generator, `motor.absolute_position(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_motor_speed_value = (block, generator) =>
    spikeExpression(generator, `(motor.velocity(${spikePort(block.getFieldValue("PORT"))}) / 10)`);

  pythonGenerator.forBlock.spike_motor_hold = (block, generator) =>
    spikeStatement(
      generator,
      `motor.stop(${spikePort(block.getFieldValue("PORT"))}, stop=motor.HOLD)\nspike_mark_motors_stopped(${spikePort(block.getFieldValue("PORT"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_go_to_relative_position = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_go_to_relative_position(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "POSITION")}, ${getNumberField(block, "SPEED", 60)})\n`,
    );

  pythonGenerator.forBlock.spike_motor_set_relative_position = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_relative_position_value(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "POSITION")})\n`,
    );

  pythonGenerator.forBlock.spike_motor_relative_position = (block, generator) =>
    spikeExpression(generator, `spike_motor_relative_position_value(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_motor_start_power = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `spike_motor_start_power(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "POWER", 100)})\n`,
    );

  pythonGenerator.forBlock.spike_motor_power_value = (block, generator) =>
    spikeExpression(generator, `spike_motor_power_value(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_motor_set_stop_method = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_stop_method_value(${spikePort(block.getFieldValue("PORT"))}, ${quote(block.getFieldValue("STOP"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_set_acceleration_profile = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_acceleration_profile_value(${spikePort(block.getFieldValue("PORT"))}, ${quote(block.getFieldValue("PROFILE"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_set_deceleration_profile = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_deceleration_profile_value(${spikePort(block.getFieldValue("PORT"))}, ${quote(block.getFieldValue("PROFILE"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_set_stall_detection = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_stall_detection_value(${spikePort(block.getFieldValue("PORT"))}, ${quote(block.getFieldValue("ENABLED"))})\n`,
    );

  pythonGenerator.forBlock.spike_motor_start_speed = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `spike_motor_start_speed_value(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "SPEED", 60)})\n`,
    );

  pythonGenerator.forBlock.spike_motor_run_for_value_with_speed = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_run_for_value(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "VALUE", 1)}, ${quote(block.getFieldValue("UNIT"))}, ${getNumberField(block, "SPEED", 60)})\n`,
    );

  pythonGenerator.forBlock.spike_motor_set_degrees_counted = (block, generator) =>
    spikeStatement(
      generator,
      `spike_motor_set_degrees_counted_value(${spikePort(block.getFieldValue("PORT"))}, ${getNumberField(block, "VALUE", 0)})\n`,
    );

  pythonGenerator.forBlock.spike_motor_was_interrupted = (block, generator) =>
    spikeExpression(generator, `spike_motor_was_interrupted_value(${spikePort(block.getFieldValue("PORT"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_move_for_rotations = (block, generator) =>
    spikeFiniteMotorStatement(
      generator,
      ["drive_base_left_port", "drive_base_right_port"],
      `motor_pair.move_for_degrees(motor_pair.PAIR_1, ${Math.trunc(getNumberField(block, "ROTATIONS") * 360)}, 0, velocity=spike_signed_speed(${quote(block.getFieldValue("DIRECTION"))}, _spike_velocity(_spike_movement_default_speed)))`,
      "spike_ensure_drive_pair()\n",
    );

  pythonGenerator.forBlock.spike_start_moving = (block, generator) =>
    spikeContinuousActuatorStatement(generator, `spike_ensure_drive_pair()\nmotor_pair.move(motor_pair.PAIR_1, ${block.getFieldValue("DIRECTION") === "left" ? -100 : block.getFieldValue("DIRECTION") === "right" ? 100 : 0}, velocity=spike_signed_speed(${quote(block.getFieldValue("DIRECTION"))}, _spike_velocity(_spike_movement_default_speed)))\nspike_mark_motors_active(drive_base_left_port, drive_base_right_port)\n`);

  pythonGenerator.forBlock.spike_move_steering_for_rotations = (block, generator) =>
    spikeFiniteMotorStatement(
      generator,
      ["drive_base_left_port", "drive_base_right_port"],
      `motor_pair.move_for_degrees(motor_pair.PAIR_1, ${Math.trunc(getNumberField(block, "ROTATIONS") * 360)}, ${Number(block.getFieldValue("STEERING") || 0)}, velocity=_spike_velocity(_spike_movement_default_speed))`,
      "spike_ensure_drive_pair()\n",
    );

  pythonGenerator.forBlock.spike_start_moving_steering = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `spike_ensure_drive_pair()\nmotor_pair.move(motor_pair.PAIR_1, ${Number(block.getFieldValue("STEERING") || 0)}, velocity=_spike_velocity(_spike_movement_default_speed))\nspike_mark_motors_active(drive_base_left_port, drive_base_right_port)\n`,
    );

  pythonGenerator.forBlock.spike_set_move_speed = (block, generator) =>
    spikeStatement(generator, `_spike_movement_default_speed = ${getNumberField(block, "SPEED")}\n`);

  pythonGenerator.forBlock.spike_stop_moving = (_block, generator) => spikeStatement(generator, "spike_drive_stop()\n");

  pythonGenerator.forBlock.spike_set_movement_motors = (block, generator) =>
    spikeStatement(generator, `spike_set_drive_base(${quote(block.getFieldValue("PAIR"))})\n`);

  pythonGenerator.forBlock.spike_set_motor_rotation_scale = (block, generator) =>
    spikeStatement(
      generator,
      `spike_set_drive_rotation_scale(${getNumberField(block, "DISTANCE")}, ${quote(block.getFieldValue("UNIT"))})\n`,
    );

  pythonGenerator.forBlock.spike_movement_move_distance_at_speed = (block, generator) =>
    spikeStatement(
      generator,
      `spike_move_distance_at_speed(${getNumberField(block, "DISTANCE", 10)}, ${quote(block.getFieldValue("UNIT"))}, ${getNumberField(block, "LEFT", 55)}, ${getNumberField(block, "RIGHT", 55)})\n`,
    );

  pythonGenerator.forBlock.spike_movement_set_acceleration_profile = (block, generator) =>
    spikeStatement(generator, `spike_movement_set_acceleration_profile_value(${quote(block.getFieldValue("PROFILE"))})\n`);

  pythonGenerator.forBlock.spike_movement_set_acceleration_time = (block, generator) =>
    spikeStatement(generator, `spike_movement_set_acceleration_time_value(${getNumberField(block, "SECONDS", 1)})\n`);

  pythonGenerator.forBlock.spike_movement_set_deceleration_time = (block, generator) =>
    spikeStatement(generator, `spike_movement_set_deceleration_time_value(${getNumberField(block, "SECONDS", 1)})\n`);

  pythonGenerator.forBlock.spike_movement_set_max_power = (block, generator) =>
    spikeStatement(generator, `spike_movement_set_max_power_value(${getNumberField(block, "POWER", 100)})\n`);

  pythonGenerator.forBlock.spike_movement_set_stop_method = (block, generator) =>
    spikeStatement(generator, `spike_movement_set_stop_method_value(${quote(block.getFieldValue("STOP"))})\n`);

  pythonGenerator.forBlock.spike_movement_start_dual_power = (block, generator) =>
    spikeContinuousActuatorStatement(generator, `spike_drive_tank(${getNumberField(block, "LEFT", 50)}, ${getNumberField(block, "RIGHT", 50)}, True)\n`);

  pythonGenerator.forBlock.spike_movement_start_dual_speed = (block, generator) =>
    spikeContinuousActuatorStatement(generator, `spike_drive_tank(${getNumberField(block, "LEFT", 50)}, ${getNumberField(block, "RIGHT", 50)}, False)\n`);

  pythonGenerator.forBlock.spike_movement_start_steer_power = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `spike_ensure_drive_pair()\nmotor_pair.move(motor_pair.PAIR_1, ${Number(block.getFieldValue("STEERING") || 0)}, velocity=_spike_velocity(${getNumberField(block, "POWER", 60)}))\nspike_mark_motors_active(drive_base_left_port, drive_base_right_port)\n`,
    );

  pythonGenerator.forBlock.spike_movement_start_steer_speed = (block, generator) =>
    spikeContinuousActuatorStatement(
      generator,
      `spike_ensure_drive_pair()\nmotor_pair.move(motor_pair.PAIR_1, ${Number(block.getFieldValue("STEERING") || 0)}, velocity=_spike_velocity(${getNumberField(block, "SPEED", 60)}))\nspike_mark_motors_active(drive_base_left_port, drive_base_right_port)\n`,
    );

  pythonGenerator.forBlock.spike_movement_steer_distance_speed = (block, generator) =>
    spikeStatement(
      generator,
      `spike_move_steering_distance_at_speed(${Number(block.getFieldValue("STEERING") || 0)}, ${getNumberField(block, "DISTANCE", 10)}, ${quote(block.getFieldValue("UNIT"))}, ${getNumberField(block, "SPEED", 55)})\n`,
    );

  pythonGenerator.forBlock.spike_movement_was_interrupted = (_block, generator) =>
    spikeExpression(generator, "spike_movement_was_interrupted_value()", Order.RELATIONAL);

  pythonGenerator.forBlock.spike_status_light = (block, generator) =>
    spikeStatement(
      generator,
      block.getFieldValue("COLOR") === "off"
        ? `light.color(light.POWER, color.BLACK)\n`
        : `light.color(light.POWER, ${spikeColor(block.getFieldValue("COLOR"))})\n`,
    );

  pythonGenerator.forBlock.spike_light_matrix_on_for_seconds = (block, generator) =>
    spikeStatement(
      generator,
      `spike_light_show_image(${spikeLightMatrixImage(block.getFieldValue("IMAGE"))})\nspike_wait_for_seconds(${getNumberField(block, "SECONDS", 2)})\nlight_matrix.clear()\n`,
    );

  pythonGenerator.forBlock.spike_light_matrix_show_image = (block, generator) =>
    spikeStatement(generator, `spike_light_show_image(${spikeLightMatrixImage(block.getFieldValue("IMAGE"))})\n`);

  pythonGenerator.forBlock.spike_light_matrix_write = (block, generator) =>
    spikeStatement(generator, `spike_light_write(${getValueCode(generator, block, "TEXT", quote("Hello"))})\n`);

  pythonGenerator.forBlock.spike_light_matrix_off = (_block, generator) => spikeStatement(generator, "light_matrix.clear()\n");

  pythonGenerator.forBlock.spike_light_matrix_set_brightness = (block, generator) =>
    spikeStatement(generator, `spike_light_set_brightness(${getNumberField(block, "BRIGHTNESS")})\n`);

  pythonGenerator.forBlock.spike_light_matrix_set_pixel = (block, generator) =>
    spikeStatement(
      generator,
      `light_matrix.set_pixel(${Math.max(0, getNumberField(block, "X", 1) - 1)}, ${Math.max(0, getNumberField(block, "Y", 1) - 1)}, int(${getNumberField(block, "BRIGHTNESS", 100)} * _spike_light_brightness / 100))\n`,
    );

  pythonGenerator.forBlock.spike_light_matrix_rotate = (block, generator) =>
    spikeStatement(generator, `spike_light_rotate(${quote(block.getFieldValue("DIRECTION"))})\n`);

  pythonGenerator.forBlock.spike_light_matrix_set_orientation = (block, generator) =>
    spikeStatement(generator, `spike_light_set_orientation(${spikeLightOrientation(block.getFieldValue("ORIENTATION"))})\n`);

  pythonGenerator.forBlock.spike_power_button_light = (block, generator) =>
    spikeStatement(generator, `light.color(light.POWER, ${spikeColor(block.getFieldValue("COLOR"))})\n`);

  pythonGenerator.forBlock.spike_port_light_up = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Port light patterns are not supported by the SPIKE Hub OS API")\n`,
    );

  pythonGenerator.forBlock.spike_display_text = (block, generator) =>
    spikeStatement(generator, `spike_display_show_text(${getValueCode(generator, block, "TEXT", quote("HELLO"))})\n`);

  pythonGenerator.forBlock.spike_display_image = (block, generator) =>
    spikeStatement(generator, `spike_display_show_image(${spikeDisplayImage(block.getFieldValue("IMAGE"))})\n`);

  pythonGenerator.forBlock.spike_display_clear = (_block, generator) => spikeStatement(generator, "spike_display_hide()\n");

  pythonGenerator.forBlock.spike_display_write_for_seconds = (block, generator) =>
    spikeStatement(
      generator,
      `spike_display_show_text(${getValueCode(generator, block, "TEXT", quote("HELLO"))}, ${getNumberField(block, "SECONDS", 2)})\n`,
    );

  pythonGenerator.forBlock.spike_display_set_image_for_seconds = (block, generator) =>
    spikeStatement(
      generator,
      `spike_display_show_image(${spikeDisplayImage(block.getFieldValue("IMAGE"))}, ${getNumberField(block, "SECONDS", 2)})\n`,
    );

  pythonGenerator.forBlock.spike_display_next_image = (_block, generator) =>
    spikeStatement(generator, "spike_display_next_image()\n");

  pythonGenerator.forBlock.spike_display_show_mode = (block, generator) =>
    spikeStatement(generator, `spike_display_set_mode(${quote(block.getFieldValue("MODE"))})\n`);

  pythonGenerator.forBlock.spike_display_hide = (_block, generator) =>
    spikeStatement(generator, "spike_display_hide()\n");

  pythonGenerator.forBlock.spike_play_sound_until_done = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Named sounds play on the computer and are unavailable without the LEGO SPIKE app bridge")\n`,
    );

  pythonGenerator.forBlock.spike_start_sound = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Named sounds play on the computer and are unavailable without the LEGO SPIKE app bridge")\n`,
    );

  pythonGenerator.forBlock.spike_speaker_beep = (block, generator) =>
    spikeStatement(
      generator,
      `_spike_run(sound.beep(${getNumberField(block, "FREQUENCY", 60)}, ${Math.trunc(getNumberField(block, "SECONDS", 0.2) * 1000)}))\n`,
    );

  pythonGenerator.forBlock.spike_start_beep = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Start beep without a duration is not supported by the SPIKE Hub OS API; use beep for seconds")\n`,
    );

  pythonGenerator.forBlock.spike_stop_all_sounds = (_block, generator) => spikeStatement(generator, "sound.stop()\n");

  pythonGenerator.forBlock.spike_change_sound_effect = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Computer sound effects require the LEGO SPIKE app bridge")\n`,
    );

  pythonGenerator.forBlock.spike_set_sound_effect = (block, generator) =>
    spikeStatement(
      generator,
      `raise RuntimeError("Computer sound effects require the LEGO SPIKE app bridge")\n`,
    );

  pythonGenerator.forBlock.spike_clear_sound_effects = (_block, generator) =>
    spikeStatement(generator, 'raise RuntimeError("Computer sound effects require the LEGO SPIKE app bridge")\n');

  pythonGenerator.forBlock.spike_change_volume_by = (block, generator) =>
    spikeStatement(generator, `spike_change_volume_value(${getNumberField(block, "AMOUNT", -10)})\n`);

  pythonGenerator.forBlock.spike_set_volume = (block, generator) =>
    spikeStatement(generator, `spike_set_volume_value(${getNumberField(block, "AMOUNT", 100)})\n`);

  pythonGenerator.forBlock.spike_volume = (_block, generator) => spikeExpression(generator, "_spike_volume");

  pythonGenerator.forBlock.spike_music_set_tempo = (block, generator) =>
    spikeStatement(generator, `spike_music_set_tempo_value(${getNumberField(block, "BPM", 120)})\n`);

  pythonGenerator.forBlock.spike_music_play_note = (block, generator) =>
    spikeStatement(
      generator,
      `spike_music_play_note_value(${quote(block.getFieldValue("NOTE"))}, ${getNumberField(block, "BEATS", 1)})\n`,
    );

  pythonGenerator.forBlock.spike_music_stop = (_block, generator) => spikeStatement(generator, "spike_music_stop_value()\n");

  pythonGenerator.forBlock.spike_music_change_tempo = (block, generator) =>
    spikeStatement(generator, `spike_music_change_tempo_value(${getNumberField(block, "BPM", 10)})\n`);

  pythonGenerator.forBlock.spike_music_play_drum = (block, generator) =>
    spikeStatement(
      generator,
      `spike_music_play_drum_value(${quote(block.getFieldValue("DRUM"))}, ${getNumberField(block, "BEATS", 1)})\n`,
    );

  pythonGenerator.forBlock.spike_music_rest = (block, generator) =>
    spikeStatement(generator, `spike_music_rest_value(${getNumberField(block, "BEATS", 1)})\n`);

  pythonGenerator.forBlock.spike_music_set_instrument = (block, generator) =>
    spikeStatement(generator, `spike_music_set_instrument_value(${quote(block.getFieldValue("INSTRUMENT"))})\n`);

  pythonGenerator.forBlock.spike_music_tempo_value = (_block, generator) =>
    spikeExpression(generator, "spike_music_tempo_value()");

  pythonGenerator.forBlock.spike_wait_seconds = (block, generator) =>
    spikeStatement(generator, `spike_wait_for_seconds(${getNumberField(block, "SECONDS", 1)})\n`);

  pythonGenerator.forBlock.spike_print = (block, generator) =>
    spikeStatement(generator, `print(${getValueCode(generator, block, "VALUE", quote("SPIKE ready"))})\n`);

  pythonGenerator.forBlock.spike_repeat_times = (block, generator) => {
    const body = generator.statementToCode(block, "DO") || generator.PASS;
    const yieldCode = generator.pycollabAsyncRuntime_
      ? `${generator.INDENT}await _spike_yield(_spike_context)\n`
      : "";
    return `for ${generator.nameDB_.getDistinctName("count", Blockly.Names.NameType.VARIABLE)} in range(${Math.max(0, Math.trunc(getNumberField(block, "TIMES", 10)))}):\n${body}${yieldCode}`;
  };

  pythonGenerator.forBlock.spike_forever = (block, generator) => {
    const body = generator.statementToCode(block, "DO") || generator.PASS;
    const yieldCode = generator.pycollabAsyncRuntime_
      ? `${generator.INDENT}await _spike_yield(_spike_context)\n`
      : "";
    return `while True:\n${body}${yieldCode}`;
  };

  pythonGenerator.forBlock.spike_if = (block, generator) => {
    const condition = getValueCode(generator, block, "CONDITION", "False");
    const body = generator.statementToCode(block, "DO") || generator.PASS;
    return `if ${condition}:\n${body}`;
  };

  pythonGenerator.forBlock.spike_if_else = (block, generator) => {
    const condition = getValueCode(generator, block, "CONDITION", "False");
    const body = generator.statementToCode(block, "DO") || generator.PASS;
    const elseBody = generator.statementToCode(block, "ELSE") || generator.PASS;
    return `if ${condition}:\n${body}else:\n${elseBody}`;
  };

  pythonGenerator.forBlock.spike_wait_until = (block, generator) => {
    const condition = getValueCode(generator, block, "CONDITION", "False");
    if (generator.pycollabAsyncRuntime_) {
      return `await runloop.until(lambda: bool(${condition}) or _spike_context_cancelled(_spike_context))\n_spike_check(_spike_context)\n`;
    }
    return `while not (${condition}):\n${generator.INDENT}spike_wait_for_seconds(0.05)\n`;
  };

  pythonGenerator.forBlock.spike_repeat_until = (block, generator) => {
    const condition = getValueCode(generator, block, "CONDITION", "False");
    const body = generator.statementToCode(block, "DO") || generator.PASS;
    const yieldCode = generator.pycollabAsyncRuntime_
      ? `${generator.INDENT}await _spike_yield(_spike_context)\n`
      : "";
    return `while not (${condition}):\n${body}${yieldCode}`;
  };

  pythonGenerator.forBlock.spike_stop_other_stacks = (_block, generator) =>
    spikeStatement(
      generator,
      generator.pycollabAsyncRuntime_
        ? "_spike_stop_other_stacks(_spike_context)\n"
        : "spike_stop_other_stacks_value()\n",
    );

  pythonGenerator.forBlock.spike_stop = (_block, generator) =>
    generator.pycollabAsyncRuntime_
      ? "_spike_stop_all(_spike_context)\n"
      : "raise SystemExit\n";

  pythonGenerator.forBlock.spike_color_sensor_is_color = (block, generator) =>
    spikeExpression(
      generator,
      `color_sensor.color(${spikePort(block.getFieldValue("PORT"))}) == ${spikeColor(block.getFieldValue("COLOR"))}`,
      Order.RELATIONAL,
    );

  pythonGenerator.forBlock.spike_color_sensor_color = (block, generator) =>
    spikeExpression(generator, `color_sensor.color(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_color_sensor_reflection_compare = (block, generator) =>
    spikeExpression(
      generator,
      `color_sensor.reflection(${spikePort(block.getFieldValue("PORT"))}) ${block.getFieldValue("COMPARE")} ${getNumberField(block, "VALUE", 50)}`,
      Order.RELATIONAL,
    );

  pythonGenerator.forBlock.spike_color_sensor_reflected = (block, generator) =>
    spikeExpression(generator, `color_sensor.reflection(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_force_sensor_state = (block, generator) =>
    spikeExpression(generator, `force_sensor.pressed(${spikePort(block.getFieldValue("PORT"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_force_sensor_pressed = pythonGenerator.forBlock.spike_force_sensor_state;

  pythonGenerator.forBlock.spike_force_sensor_percentage = (block, generator) =>
    spikeExpression(generator, `force_sensor.force(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_distance_sensor_compare = (block, generator) => {
    const compare = block.getFieldValue("COMPARE") === "farther" ? ">" : "<";
    return spikeExpression(
      generator,
      `(distance_sensor.distance(${spikePort(block.getFieldValue("PORT"))}) / 10) ${compare} ${getNumberField(block, "DISTANCE", 15)}`,
      Order.RELATIONAL,
    );
  };

  pythonGenerator.forBlock.spike_distance_sensor_distance = (block, generator) =>
    block.getFieldValue("UNIT") === "percent"
      ? spikeExpression(generator, `min(100, int(distance_sensor.distance(${spikePort(block.getFieldValue("PORT"))}) / 2))`)
      : spikeExpression(generator, `(distance_sensor.distance(${spikePort(block.getFieldValue("PORT"))}) / 10)`);

  pythonGenerator.forBlock.spike_motion_sensor_is_tilted = (block, generator) =>
    spikeExpression(generator, `spike_motion_is_tilted(${quote(block.getFieldValue("DIRECTION"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_motion_sensor_face_up = (block, generator) =>
    spikeExpression(generator, `motion_sensor.up_face() == ${spikeMotionFace(block.getFieldValue("FACE"))}`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_motion_sensor_is_shaken = (_block, generator) =>
    spikeExpression(generator, "motion_sensor.gesture() == motion_sensor.SHAKEN", Order.RELATIONAL);

  pythonGenerator.forBlock.spike_motion_sensor_tilt_angle = (block, generator) =>
    spikeExpression(generator, `spike_motion_tilt_angle(${quote(block.getFieldValue("AXIS"))})`);

  pythonGenerator.forBlock.spike_motion_sensor_set_yaw_angle = (block, generator) =>
    spikeStatement(generator, `motion_sensor.reset_yaw(${getNumberField(block, "ANGLE", 0)})\n`);

  pythonGenerator.forBlock.spike_button_is_pressed = (block, generator) =>
    spikeExpression(generator, `button.pressed(${spikeButton(block.getFieldValue("BUTTON"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_timer_value = (_block, generator) => spikeExpression(generator, "(timer.now() / 1000)");

  pythonGenerator.forBlock.spike_timer_reset = (_block, generator) => spikeStatement(generator, "timer.reset()\n");

  pythonGenerator.forBlock.spike_motion_sensor_acceleration = (block, generator) =>
    spikeExpression(generator, `spike_motion_acceleration(${quote(block.getFieldValue("AXIS"))})`);

  pythonGenerator.forBlock.spike_motion_sensor_angular_velocity = (block, generator) =>
    spikeExpression(generator, `spike_motion_angular_velocity(${quote(block.getFieldValue("AXIS"))})`);

  pythonGenerator.forBlock.spike_color_sensor_color_number = (block, generator) =>
    spikeExpression(generator, `spike_color_number(${spikePort(block.getFieldValue("PORT"))})`);

  pythonGenerator.forBlock.spike_color_sensor_raw_channel = (block, generator) =>
    spikeExpression(generator, `spike_color_raw(${spikePort(block.getFieldValue("PORT"))}, ${quote(block.getFieldValue("CHANNEL"))})`);

  pythonGenerator.forBlock.spike_motion_sensor_orientation = (_block, generator) =>
    spikeExpression(generator, "spike_motion_orientation()");

  pythonGenerator.forBlock.spike_motion_sensor_gesture = (_block, generator) =>
    spikeExpression(generator, "motion_sensor.gesture()");

  pythonGenerator.forBlock.spike_motion_sensor_set_orientation = (block, generator) =>
    spikeStatement(generator, `spike_motion_set_orientation(${quote(block.getFieldValue("UP"))})\n`);

  pythonGenerator.forBlock.spike_motion_sensor_motion = (block, generator) =>
    spikeExpression(generator, `spike_motion_is_gesture(${quote(block.getFieldValue("MOTION"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_number_between = (block, generator) => {
    const value = getValueCode(generator, block, "VALUE", "0");
    const lower = getValueCode(generator, block, "LOWER", "-10");
    const upper = getValueCode(generator, block, "UPPER", "10");
    const tempValue = generator.nameDB_.getDistinctName("between_value", Blockly.Names.NameType.VARIABLE);
    return [`(${tempValue} := ${value}) >= ${lower} and ${tempValue} <= ${upper}`, Order.LOGICAL_AND];
  };

  pythonGenerator.forBlock.spike_text_contains = (block, generator) => {
    const text = getValueCode(generator, block, "TEXT", quote("apple"));
    const subtext = getValueCode(generator, block, "SUBTEXT", quote("a"));
    return [`str(${subtext}) in str(${text})`, Order.RELATIONAL];
  };

  pythonGenerator.forBlock.spike_operator_random = (block, generator) => {
    ensureSpikeGeneratorSetup(generator);
    generator.definitions_.import_spike_random = "import random";
    const from = getValueCode(generator, block, "FROM", "1");
    const to = getValueCode(generator, block, "TO", "10");
    return [`random.randint(int(${from}), int(${to}))`, Order.FUNCTION_CALL];
  };

  const twoInputExpression = (block, generator, operator, fallback = "0", order = Order.ADDITION) => {
    const left = getValueCode(generator, block, "A", fallback, order);
    const right = getValueCode(generator, block, "B", fallback, order);
    return [`${left} ${operator} ${right}`, order];
  };

  pythonGenerator.forBlock.spike_operator_add = (block, generator) =>
    twoInputExpression(block, generator, "+", "0", Order.ADDITION);

  pythonGenerator.forBlock.spike_operator_subtract = (block, generator) =>
    twoInputExpression(block, generator, "-", "0", Order.ADDITION);

  pythonGenerator.forBlock.spike_operator_multiply = (block, generator) =>
    twoInputExpression(block, generator, "*", "0", Order.MULTIPLICATION);

  pythonGenerator.forBlock.spike_operator_divide = (block, generator) =>
    twoInputExpression(block, generator, "/", "1", Order.MULTIPLICATION);

  pythonGenerator.forBlock.spike_operator_compare = (block, generator) => {
    const left = getValueCode(generator, block, "LEFT", "0", Order.RELATIONAL);
    const right = getValueCode(generator, block, "RIGHT", "100", Order.RELATIONAL);
    const operator = block.getFieldValue("OPERATOR") === "=" ? "==" : block.getFieldValue("OPERATOR");
    return [`${left} ${operator} ${right}`, Order.RELATIONAL];
  };

  pythonGenerator.forBlock.spike_operator_and = (block, generator) => {
    const left = getValueCode(generator, block, "A", "False", Order.LOGICAL_AND);
    const right = getValueCode(generator, block, "B", "False", Order.LOGICAL_AND);
    return [`${left} and ${right}`, Order.LOGICAL_AND];
  };

  pythonGenerator.forBlock.spike_operator_or = (block, generator) => {
    const left = getValueCode(generator, block, "A", "False", Order.LOGICAL_OR);
    const right = getValueCode(generator, block, "B", "False", Order.LOGICAL_OR);
    return [`${left} or ${right}`, Order.LOGICAL_OR];
  };

  pythonGenerator.forBlock.spike_operator_not = (block, generator) =>
    [`not (${getValueCode(generator, block, "VALUE", "False")})`, Order.LOGICAL_NOT];

  pythonGenerator.forBlock.spike_text_join = (block, generator) => {
    const left = getValueCode(generator, block, "A", quote("apple"));
    const right = getValueCode(generator, block, "B", quote("banana"));
    return [`str(${left}) + str(${right})`, Order.ADDITION];
  };

  pythonGenerator.forBlock.spike_text_letter_of = (block, generator) => {
    const index = getValueCode(generator, block, "INDEX", "1");
    const text = getValueCode(generator, block, "TEXT", quote("apple"));
    return [`str(${text})[max(0, int(${index}) - 1)]`, Order.FUNCTION_CALL];
  };

  pythonGenerator.forBlock.spike_text_length = (block, generator) =>
    [`len(str(${getValueCode(generator, block, "TEXT", quote("apple"))}))`, Order.FUNCTION_CALL];

  pythonGenerator.forBlock.spike_operator_mod = (block, generator) =>
    twoInputExpression(block, generator, "%", "1", Order.MULTIPLICATION);

  pythonGenerator.forBlock.spike_operator_round = (block, generator) =>
    [`round(${getValueCode(generator, block, "VALUE", "0")})`, Order.FUNCTION_CALL];

  pythonGenerator.forBlock.spike_operator_abs = (block, generator) =>
    [`abs(${getValueCode(generator, block, "VALUE", "0")})`, Order.FUNCTION_CALL];

  pythonGenerator.forBlock.spike_weather_value = (block, generator) => {
    ensureSpikeGeneratorSetup(generator);
    return [`spike_weather_value(${quote(block.getFieldValue("METRIC"))})`, Order.FUNCTION_CALL];
  };

  pythonGenerator.forBlock.spike_weather_condition = (_block, generator) =>
    spikeExpression(generator, "spike_weather_condition_value()");

  pythonGenerator.forBlock.spike_weather_temperature = (_block, generator) =>
    spikeExpression(generator, `spike_weather_value(${quote("temperature")})`);

  pythonGenerator.forBlock.spike_weather_precipitation = (_block, generator) =>
    spikeExpression(generator, `spike_weather_value(${quote("precipitation")})`);

  pythonGenerator.forBlock.spike_weather_pressure = (_block, generator) =>
    spikeExpression(generator, `spike_weather_value(${quote("pressure")})`);

  pythonGenerator.forBlock.spike_weather_wind_speed = (_block, generator) =>
    spikeExpression(generator, `spike_weather_value(${quote("windSpeed")})`);

  pythonGenerator.forBlock.spike_weather_wind_direction = (_block, generator) =>
    spikeExpression(generator, `spike_weather_value(${quote("windDirection")})`);

  pythonGenerator.forBlock.spike_weather_set_location = (block, generator) =>
    spikeStatement(generator, `spike_weather_set_location_value(${getValueCode(generator, block, "TEXT", quote("Billund"))})\n`);

  pythonGenerator.forBlock.spike_weather_location = (_block, generator) =>
    spikeExpression(generator, "spike_weather_location_value()");

  pythonGenerator.forBlock.spike_weather_change_time = (block, generator) =>
    spikeStatement(generator, `spike_weather_change_time_value(${getNumberField(block, "HOURS", 1)})\n`);

  pythonGenerator.forBlock.spike_weather_reset_time = (_block, generator) =>
    spikeStatement(generator, "spike_weather_reset_time_value()\n");

  pythonGenerator.forBlock.spike_weather_set_forecast = (block, generator) =>
    spikeStatement(
      generator,
      `spike_weather_set_forecast_value(${quote(block.getFieldValue("DAY"))}, ${getNumberField(block, "HOUR", 12)})\n`,
    );

  pythonGenerator.forBlock.spike_weather_time_offset = (_block, generator) =>
    spikeExpression(generator, "spike_weather_time_offset_value()");

  pythonGenerator.forBlock.spike_weather_is_condition = (block, generator) =>
    spikeExpression(generator, `spike_weather_is_condition_value(${quote(block.getFieldValue("CONDITION"))})`, Order.RELATIONAL);

  pythonGenerator.forBlock.spike_line_graph_plot = (block, generator) =>
    spikeStatement(
      generator,
      `spike_line_graph_plot_value(${getValueCode(generator, block, "VALUE", "0")}, ${quote(block.getFieldValue("COLOR"))})\n`,
    );

  pythonGenerator.forBlock.spike_line_graph_show = (block, generator) =>
    spikeStatement(generator, `spike_line_graph_show(${quote(block.getFieldValue("MODE"))})\n`);

  pythonGenerator.forBlock.spike_line_graph_hide = (_block, generator) =>
    spikeStatement(generator, "spike_line_graph_hide()\n");

  pythonGenerator.forBlock.spike_line_graph_clear = (_block, generator) =>
    spikeStatement(generator, "spike_line_graph_clear()\n");

  pythonGenerator.forBlock.spike_line_graph_clear_color = (block, generator) =>
    spikeStatement(generator, `spike_line_graph_clear_color(${quote(block.getFieldValue("COLOR"))})\n`);

  pythonGenerator.forBlock.spike_line_graph_get_value = (block, generator) => {
    const color = quote(block.getFieldValue("COLOR"));
    const valueType = block.getFieldValue("VALUE_TYPE");
    if (valueType === "average") {
      return [
        `(lambda _values: (sum(_values) / len(_values)) if _values else 0)(_spike_line_graph_store.get(${color}, []))`,
        Order.FUNCTION_CALL,
      ];
    }
    if (valueType === "max") {
      return [`max(_spike_line_graph_store.get(${color}, [0]))`, Order.FUNCTION_CALL];
    }
    if (valueType === "min") {
      return [`min(_spike_line_graph_store.get(${color}, [0]))`, Order.FUNCTION_CALL];
    }
    return [`spike_line_graph_get_value(${color})`, Order.FUNCTION_CALL];
  };

  pythonGenerator.forBlock.spike_line_graph_reset_timer = (_block, generator) =>
    spikeStatement(generator, "spike_line_graph_reset_timer()\n");

  pythonGenerator.forBlock.spike_line_graph_timer_value = (_block, generator) =>
    spikeExpression(generator, "spike_line_graph_timer_value()");

  pythonGenerator.forBlock.spike_bar_graph_show = (block, generator) =>
    spikeStatement(generator, `spike_bar_graph_show_value(${quote(block.getFieldValue("MODE"))})\n`);

  pythonGenerator.forBlock.spike_bar_graph_set_value = (block, generator) =>
    spikeStatement(
      generator,
      `spike_bar_graph_set_value(${quote(block.getFieldValue("COLOR"))}, ${getValueCode(generator, block, "VALUE", "0")})\n`,
    );

  pythonGenerator.forBlock.spike_bar_graph_change_value = (block, generator) =>
    spikeStatement(
      generator,
      `spike_bar_graph_change_value(${quote(block.getFieldValue("COLOR"))}, ${getValueCode(generator, block, "VALUE", "0")})\n`,
    );

  pythonGenerator.forBlock.spike_bar_graph_get_value = (block, generator) =>
    spikeExpression(generator, `spike_bar_graph_get_value(${quote(block.getFieldValue("COLOR"))})`);

  pythonGenerator.forBlock.spike_bar_graph_hide = (_block, generator) =>
    spikeStatement(generator, "spike_bar_graph_hide()\n");

  pythonGenerator.forBlock.spike_bar_graph_clear = (_block, generator) =>
    spikeStatement(generator, "spike_bar_graph_clear()\n");

  spikeTheme = Blockly.Theme.defineTheme("pycollab-spike", {
    base: Blockly.Themes?.Zelos || Blockly.Themes?.Classic,
    blockStyles: {
      spike_motors_blocks: {
        colourPrimary: "#1c8be7",
        colourSecondary: "#177bd4",
        colourTertiary: "#0f67bc",
      },
      spike_motor_blocks: {
        colourPrimary: "#1c8be7",
        colourSecondary: "#177bd4",
        colourTertiary: "#0f67bc",
      },
      spike_movement_blocks: {
        colourPrimary: "#ef45bf",
        colourSecondary: "#df34b0",
        colourTertiary: "#c11d93",
      },
      spike_light_blocks: {
        colourPrimary: "#8b5cf6",
        colourSecondary: "#7648e8",
        colourTertiary: "#6038ca",
      },
      spike_display_blocks: {
        colourPrimary: "#26b8aa",
        colourSecondary: "#1ea99d",
        colourTertiary: "#128b80",
      },
      spike_sound_blocks: {
        colourPrimary: "#b661f1",
        colourSecondary: "#a651e6",
        colourTertiary: "#8d3fd0",
      },
      spike_music_blocks: {
        colourPrimary: "#1eb9a6",
        colourSecondary: "#15ab97",
        colourTertiary: "#0e8a7b",
      },
      spike_sensor_blocks: {
        colourPrimary: "#34c6f0",
        colourSecondary: "#1fb5df",
        colourTertiary: "#1096be",
      },
      spike_control_blocks: {
        colourPrimary: "#ffb022",
        colourSecondary: "#ef9f12",
        colourTertiary: "#d18400",
      },
      spike_events_blocks: {
        colourPrimary: "#f7c414",
        colourSecondary: "#e7b101",
        colourTertiary: "#ca9500",
        hat: "cap",
      },
      spike_event_blocks: {
        colourPrimary: "#f7c414",
        colourSecondary: "#e7b101",
        colourTertiary: "#ca9500",
      },
      spike_operator_blocks: {
        colourPrimary: "#06b64b",
        colourSecondary: "#029f42",
        colourTertiary: "#028237",
      },
      spike_weather_blocks: {
        colourPrimary: "#14b8a6",
        colourSecondary: "#0fa693",
        colourTertiary: "#0b8a7b",
      },
      spike_graph_blocks: {
        colourPrimary: "#13b7aa",
        colourSecondary: "#0ea79b",
        colourTertiary: "#0a8a82",
      },
      logic_blocks: {
        colourPrimary: "#06b64b",
        colourSecondary: "#029f42",
        colourTertiary: "#028237",
      },
      math_blocks: {
        colourPrimary: "#06b64b",
        colourSecondary: "#029f42",
        colourTertiary: "#028237",
      },
      text_blocks: {
        colourPrimary: "#06b64b",
        colourSecondary: "#029f42",
        colourTertiary: "#028237",
      },
      variable_blocks: {
        colourPrimary: "#ff8a2d",
        colourSecondary: "#ef791c",
        colourTertiary: "#d8660b",
      },
      variable_dynamic_blocks: {
        colourPrimary: "#ff8a2d",
        colourSecondary: "#ef791c",
        colourTertiary: "#d8660b",
      },
      list_blocks: {
        colourPrimary: "#ff8a2d",
        colourSecondary: "#ef791c",
        colourTertiary: "#d8660b",
      },
      procedure_blocks: {
        colourPrimary: "#ff5a63",
        colourSecondary: "#ef4953",
        colourTertiary: "#d63843",
      },
    },
    categoryStyles: {
      spike_motors_category: { colour: CATEGORY_META.motors.accent },
      spike_movement_category: { colour: CATEGORY_META.movement.accent },
      spike_light_category: { colour: CATEGORY_META.light.accent },
      spike_sound_category: { colour: CATEGORY_META.sound.accent },
      spike_events_category: { colour: CATEGORY_META.events.accent },
      spike_control_category: { colour: CATEGORY_META.control.accent },
      spike_sensor_category: { colour: CATEGORY_META.sensors.accent },
      spike_operator_category: { colour: CATEGORY_META.operators.accent },
      spike_more_motors_category: { colour: CATEGORY_META.moreMotors.accent },
      spike_more_movement_category: { colour: CATEGORY_META.moreMovement.accent },
      spike_more_sensors_category: { colour: CATEGORY_META.moreSensors.accent },
      spike_music_category: { colour: CATEGORY_META.music.accent },
      spike_display_category: { colour: CATEGORY_META.display.accent },
      spike_variable_category: { colour: CATEGORY_META.variables.accent },
      spike_my_blocks_category: { colour: CATEGORY_META.myBlocks.accent },
      spike_weather_category: { colour: CATEGORY_META.weather.accent },
      spike_line_graph_category: { colour: CATEGORY_META.lineGraph.accent },
      spike_bar_graph_category: { colour: CATEGORY_META.barGraph.accent },
    },
    componentStyles: {
      workspaceBackgroundColour: "#f6f5f2",
      toolboxBackgroundColour: "#f3f3f2",
      toolboxForegroundColour: "#5d6575",
      flyoutBackgroundColour: "#ffffff",
      flyoutForegroundColour: "#142132",
      flyoutOpacity: 1,
      scrollbarColour: "#cdd5df",
      insertionMarkerColour: "#f7c414",
      insertionMarkerOpacity: 0.28,
      cursorColour: "#142132",
      blackBackground: "#142132",
    },
    fontStyle: {
      family: "'SF Pro Display', 'Avenir Next', 'Helvetica Neue', 'Segoe UI', sans-serif",
      weight: "700",
      size: 12,
    },
    startHats: true,
  });

  spikeBlocksRegistered = true;
}
