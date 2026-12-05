import { HandLandmarker, FilesetResolver } from
  "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs";

const video = document.getElementById("video");
const canvas = document.getElementById("canvas");
const ctx = canvas.getContext("2d");
const statusText = document.getElementById("status");

// "Right" = draw with your LEFT hand, "Left" = draw with your RIGHT hand
const DRAW_HAND = "Right";
const COLORS = { "1": "cyan", "2": "lime", "3": "yellow", "4": "white" };

let handLandmarker;
let lastTime = -1;
let color = "cyan";
let neon = true;
let strokes = [];
let currentStroke = null;
let grabbed = [];
let movePinching = false;
let drawPinching = false;
let lastPoint = null;
let lastSpread = null;
let mode = "Ready";

// Load the hand tracking model
async function loadModel() {
  const vision = await FilesetResolver.forVisionTasks(
    "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
  );
  handLandmarker = await HandLandmarker.createFromOptions(vision, {
    baseOptions: {
      modelAssetPath: "https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task"
    },
    runningMode: "VIDEO",
    numHands: 2
  });
}

// Turn on the webcam
async function startCamera() {
  video.srcObject = await navigator.mediaDevices.getUserMedia({
    video: { width: 640, height: 480 }
  });
  await video.play();
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
}

function distance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function toPixels(p) {
  return { x: p.x * canvas.width, y: p.y * canvas.height };
}

function isFingerUp(hand, tip, joint) {
  return distance(hand[tip], hand[0]) > distance(hand[joint], hand[0]);
}

// Check whether thumb and index finger are pinching
function readPinch(hand, wasPinching) {
  const thumb = toPixels(hand[4]);
  const index = toPixels(hand[8]);
  const size = distance(toPixels(hand[0]), toPixels(hand[9]));
  const gap = distance(thumb, index) / size;
  return {
    active: wasPinching ? gap < 0.45 : gap < 0.3,
    point: { x: (thumb.x + index.x) / 2, y: (thumb.y + index.y) / 2 }
  };
}

function drawCursor(p, ringColor, radius = 8) {
  ctx.beginPath();
  ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
  ctx.strokeStyle = ringColor;
  ctx.lineWidth = 3;
  ctx.stroke();
}

// Eraser: remove points inside the circle and split the lines
function erase(center, radius) {
  const result = [];
  for (const stroke of strokes) {
    if (!stroke.some(p => distance(p, center) < radius)) {
      result.push(stroke);
      continue;
    }
    let piece = [];
    for (const p of [...stroke, null]) {
      if (p && distance(p, center) >= radius) {
        piece.push(p);
      } else {
        if (piece.length > 1) {
          piece.color = stroke.color;
          result.push(piece);
        }
        piece = [];
      }
    }
  }
  strokes = result;
}

// Drawing hand: index finger draws, open palm erases
function handleDrawing(hand) {
  const index = isFingerUp(hand, 8, 6);
  const middle = isFingerUp(hand, 12, 10);
  const ring = isFingerUp(hand, 16, 14);
  const pinky = isFingerUp(hand, 20, 18);
  const tip = toPixels(hand[8]);

  if (index && middle && ring && pinky) {
    currentStroke = null;
    const palm = toPixels(hand[9]);
    erase(palm, 40);
    drawCursor(palm, "red", 40);
    mode = "Erasing...";
  } else if (index && !middle) {
    if (!currentStroke) {
      currentStroke = [tip];
      currentStroke.color = color;
      strokes.push(currentStroke);
    } else {
      const last = currentStroke[currentStroke.length - 1];
      currentStroke.push({ x: (last.x + tip.x) / 2, y: (last.y + tip.y) / 2 });
    }
    drawCursor(tip, color);
    mode = "Drawing...";
  } else {
    currentStroke = null;
    drawCursor(tip, "gray");
  }
}

function isTouching(a, b) {
  return a.some(p => b.some(q => distance(p, q) < 30));
}

// Find the pinched line and all lines connected to it
function findObject(point) {
  const first = strokes.find(s => s.some(p => distance(p, point) < 40));
  if (!first) return [];
  const group = [first];
  for (const member of group) {
    for (const s of strokes) {
      if (!group.includes(s) && isTouching(member, s)) group.push(s);
    }
  }
  return group;
}

// Stretch the grabbed object around its centre
function resize(scale) {
  const points = grabbed.flatMap(s => s);
  const cx = points.reduce((sum, p) => sum + p.x, 0) / points.length;
  const cy = points.reduce((sum, p) => sum + p.y, 0) / points.length;
  for (const p of points) {
    p.x = cx + (p.x - cx) * scale;
    p.y = cy + (p.y - cy) * scale;
  }
}

// Decide what each hand is doing
function handleHands(drawHand, moveHand) {
  const move = moveHand ? readPinch(moveHand, movePinching) : null;
  const draw = drawHand ? readPinch(drawHand, drawPinching) : null;

  if (move && move.active) {
    if (!movePinching) {
      grabbed = findObject(move.point);
      lastSpread = null;
    } else if (grabbed.length && draw && draw.active) {
      const spread = distance(move.point, draw.point);
      if (lastSpread) resize(spread / lastSpread);
      lastSpread = spread;
      mode = "Resizing...";
    } else {
      for (const s of grabbed) {
        for (const p of s) {
          p.x += move.point.x - lastPoint.x;
          p.y += move.point.y - lastPoint.y;
        }
      }
      lastSpread = null;
      if (grabbed.length) mode = "Moving...";
    }
    lastPoint = move.point;
  } else {
    grabbed = [];
    lastSpread = null;
  }

  movePinching = Boolean(move && move.active);
  drawPinching = Boolean(draw && draw.active);

  if (move) {
    drawCursor(move.point, move.active ? "red" : "orange");
  }

  if (!draw) {
    currentStroke = null;
  } else if (draw.active) {
    currentStroke = null;
    drawCursor(draw.point, "red");
  } else {
    handleDrawing(drawHand);
  }
}

// Show all lines, with neon glow
function drawStrokes(target) {
  target.save();
  target.lineWidth = 6;
  target.lineCap = "round";
  target.lineJoin = "round";
  for (const s of strokes) {
    const c = grabbed.includes(s) ? "magenta" : s.color;
    target.strokeStyle = c;
    target.shadowColor = c;
    target.shadowBlur = neon ? 20 : 0;
    target.beginPath();
    for (const p of s) target.lineTo(p.x, p.y);
    target.stroke();
  }
  target.restore();
}

// Download the drawing as an image
function saveDrawing() {
  const out = document.createElement("canvas");
  out.width = canvas.width;
  out.height = canvas.height;
  const o = out.getContext("2d");
  o.fillStyle = "#111";
  o.fillRect(0, 0, out.width, out.height);
  o.translate(out.width, 0);
  o.scale(-1, 1);
  drawStrokes(o);
  const link = document.createElement("a");
  link.download = "my-air-drawing.png";
  link.href = out.toDataURL("image/png");
  link.click();
}

// Colour boxes and commands above the video
function showStatus() {
  const boxes = Object.entries(COLORS).map(([key, c]) =>
    `${key} <span style="display:inline-block;width:14px;height:14px;
     background:${c};vertical-align:middle;margin-right:10px;
     outline:${c === color ? "3px solid magenta" : "none"}"></span>`
  ).join("");
  statusText.innerHTML =
    `${boxes}| U: undo | C: clear | S: save | G: glow | ${mode}`;
}

// Main loop
function detect() {
  if (video.currentTime !== lastTime) {
    lastTime = video.currentTime;
    const result = handLandmarker.detectForVideo(video, performance.now());
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    let drawHand = null;
    let moveHand = null;
    result.landmarks.forEach((hand, i) => {
      if (result.handednesses[i][0].categoryName === DRAW_HAND) drawHand = hand;
      else moveHand = hand;
    });

    mode = "Ready";
    drawStrokes(ctx);
    handleHands(drawHand, moveHand);
    showStatus();
  }
  requestAnimationFrame(detect);
}

// Keyboard commands
window.addEventListener("keydown", (e) => {
  if (e.ctrlKey) return;
  const key = e.key.toLowerCase();
  if (COLORS[key]) color = COLORS[key];
  if (key === "s") saveDrawing();
  if (key === "g") neon = !neon;
  if (key === "u") strokes.pop();
  if (key === "c") strokes = [];
  if (key === "u" || key === "c") {
    currentStroke = null;
    grabbed = [];
  }
});

// Start the app
async function main() {
  try {
    await loadModel();
    await startCamera();
    detect();
  } catch (err) {
    statusText.textContent = "Error: " + err.message;
  }
}

main();