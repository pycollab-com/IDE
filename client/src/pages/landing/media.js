// Real screenshots and recordings of PyCollab used on the landing page.
import cropWorkspace from "./media/crop-workspace.jpg";
import cropChat from "./media/crop-chat.jpg";
import spikeBlocks from "./media/spike-blocks.jpg";
import togetherVideo from "./media/together.mp4";
import togetherPoster from "./media/together-poster.jpg";

export const SPIKE_SHOT = { src: spikeBlocks, width: 2400, height: 1500, alt: "A SPIKE Prime project in the block editor with motor, movement and light blocks." };

export const CROPS = {
  workspace: { src: cropWorkspace, width: 510, height: 590, alt: "The Workspace panel listing Maya, Jun and Sam and the file each is editing." },
  chat: { src: cropChat, width: 720, height: 1800, alt: "The session chat panel with three messages." },
};

export const TOGETHER_VIDEO = { src: togetherVideo, poster: togetherPoster, width: 2560, height: 1600, alt: "Ana, Sam and Jun typing in different parts of main.py at the same time, each cursor labelled with their name, seen from Maya's screen." };
