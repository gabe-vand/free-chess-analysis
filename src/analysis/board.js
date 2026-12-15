import { COLORS, iconSvg } from "./icons.js";

const FILES = "abcdefgh";
export const defaultPieceUrl = (color, type) => `../img/pieces/merida/${color}${type.toUpperCase()}.svg`;
let PIECE_URL = defaultPieceUrl;

function parseFen(fen) {
  const pieces = [];
  const rows = fen.split(" ")[0].split("/");
  rows.forEach((row, r) => {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) f += +ch;
      else {
        pieces.push({
          square: FILES[f] + (8 - r),
          color: ch === ch.toUpperCase() ? "w" : "b",
          type: ch.toLowerCase(),
        });
        f++;
      }
    }
  });
  return pieces;
}

/**
 * Lightweight chessboard: squares, pieces, highlights, arrows and a move badge.
 * Interaction: drag or click-click to move (the host supplies legal targets and handles
 * moves); right-click drag to draw arrows and right-click to mark squares, as on chess.com.
 */
export class Board {
  constructor(el, { legalTargets, onMove } = {}) {
    this.el = el;
    this.legalTargets = legalTargets || (() => []);
    this.onMove = onMove || (() => {});
    this.flipped = false;
    this.fen = null;
    this.selected = null;
    this.drag = null;
    this.userArrows = []; // drawn with right-click drag: [{from, to, kind}]
    this.userMarks = []; // squares marked with right-click: [{square, kind}]
    this.piecesKey = null; // the piece placement the piece layer currently shows
    el.classList.add("board");
    el.innerHTML = `
      <div class="b-squares"></div>
      <div class="b-hl"></div>
      <div class="b-marks"></div>
      <div class="b-pieces"></div>
      <svg class="b-arrows" viewBox="0 0 8 8" preserveAspectRatio="none"></svg>
      <div class="b-badge"></div>`;
    this.squaresEl = el.querySelector(".b-squares");
    this.hlEl = el.querySelector(".b-hl");
    this.marksEl = el.querySelector(".b-marks");
    this.piecesEl = el.querySelector(".b-pieces");
    this.arrowsEl = el.querySelector(".b-arrows");
    this.badgeEl = el.querySelector(".b-badge");
    this.drawSquares();
    this.bindPointer();
  }

  // ---- geometry ----
  xy(square) {
    const f = FILES.indexOf(square[0]);
    const r = +square[1] - 1;
    return this.flipped ? { x: 7 - f, y: r } : { x: f, y: 7 - r };
  }
  squareAt(clientX, clientY) {
    const rect = this.el.getBoundingClientRect();
    const x = Math.floor(((clientX - rect.left) / rect.width) * 8);
    const y = Math.floor(((clientY - rect.top) / rect.height) * 8);
    if (x < 0 || x > 7 || y < 0 || y > 7) return null;
    const f = this.flipped ? 7 - x : x;
    const r = this.flipped ? y : 7 - y;
    return FILES[f] + (r + 1);
  }
  place(node, square) {
    const { x, y } = this.xy(square);
    node.style.transform = `translate(${x * 100}%, ${y * 100}%)`;
  }

  drawSquares() {
    let html = "";
    for (let y = 0; y < 8; y++) {
      for (let x = 0; x < 8; x++) {
        const f = this.flipped ? 7 - x : x;
        const r = this.flipped ? y : 7 - y;
        const light = (f + r) % 2 === 1;
        let coords = "";
        if (x === 0) coords += `<span class="c-rank">${r + 1}</span>`;
        if (y === 7) coords += `<span class="c-file">${FILES[f]}</span>`;
        html += `<div class="sq ${light ? "light" : "dark"}">${coords}</div>`;
      }
    }
    this.squaresEl.innerHTML = html;
  }

  /**
   * theme: null for the built-in look, or { boardImage, pieceUrl(color,type), light, dark }
   * (light/dark are CSS colours sampled from the board image, used for coordinates).
   */
  setTheme(theme) {
    PIECE_URL = theme && theme.pieceUrl ? theme.pieceUrl : defaultPieceUrl;
    // Without a board image the CSS default (the built-in wood board) shows.
    this.squaresEl.style.backgroundImage = theme && theme.boardImage ? `url("${theme.boardImage}")` : "";
    const root = document.documentElement.style;
    if (theme && theme.light) {
      root.setProperty("--sq-light", theme.light);
      root.setProperty("--sq-dark", theme.dark);
    } else {
      root.removeProperty("--sq-light");
      root.removeProperty("--sq-dark");
    }
    this.piecesKey = null;
    if (this.state) this.render(this.state);
  }

  setFlipped(flipped) {
    this.flipped = flipped;
    this.drawSquares();
    this.piecesKey = null;
    if (this.state) this.render(this.state);
  }

  /** Removes the user's own arrows and marked squares. */
  clearAnnotations() {
    if (!this.userArrows.length && !this.userMarks.length) return;
    this.userArrows = [];
    this.userMarks = [];
    this.drawAnnotations();
  }

  /**
   * state: { fen, lastMove:{from,to}, castleRook, cls, arrows:[{from,to,kind}], animate:bool,
   *          interactive:bool, check:square }
   * Rendering the same position again (engine updates do this many times a second) keeps the
   * selected piece, a drag in progress and the user's drawings.
   */
  render(state) {
    const prevFen = this.fen;
    const samePosition = prevFen === state.fen;
    this.state = state;
    this.fen = state.fen;
    if (!samePosition) {
      this.cancelDrag();
      this.clearSelection();
      this.userArrows = [];
      this.userMarks = [];
    } else if (!state.interactive) {
      this.cancelDrag();
      this.clearSelection();
    }

    // Highlights (the selection's highlight and dots are kept separately).
    let hl = "";
    const addHl = (sq, cls, color) => {
      const { x, y } = this.xy(sq);
      const tint = color ? `;--move-color:${color}` : "";
      hl += `<div class="hl ${cls}" style="transform:translate(${x * 100}%,${y * 100}%)${tint}"></div>`;
    };
    if (state.lastMove) {
      const color = COLORS[state.cls];
      const cls = color ? "last classified" : "last plain";
      addHl(state.lastMove.from, cls, color);
      addHl(state.lastMove.to, cls, color);
    }
    if (state.check) addHl(state.check, "check");
    this.hlEl.querySelectorAll(".hl:not(.sel)").forEach((n) => n.remove());
    this.hlEl.insertAdjacentHTML("afterbegin", hl);

    // Pieces: rebuilt only when the placement changes or a move is animated.
    if (state.fen.split(" ")[0] !== this.piecesKey || state.animate) this.drawPieces(state, prevFen);
    else this.snapPieces();

    this.drawAnnotations();

    // Badge
    if (state.lastMove && state.cls) {
      const { x, y } = this.xy(state.lastMove.to);
      this.badgeEl.style.display = "block";
      this.badgeEl.style.left = `${(x + 1) * 12.5}%`;
      this.badgeEl.style.top = `${y * 12.5}%`;
      this.badgeEl.innerHTML = iconSvg(state.cls);
      this.badgeEl.className = "b-badge";
    } else {
      this.badgeEl.style.display = "none";
    }
    this.el.classList.toggle("interactive", !!state.interactive);
  }

  /**
   * Brings the piece layer to state.fen by moving the existing piece images rather than
   * rebuilding them: rebuilding 32 images on every step is what made fast stepping stutter.
   * Pieces listed in state.slides ([[from, to], ...], defaulting to the last move and its castling
   * rook) glide to their new square; everything else snaps, which also cuts short any slide
   * still running from the previous step.
   */
  drawPieces(state, prevFen) {
    this.piecesKey = state.fen.split(" ")[0];
    const targets = parseFen(state.fen);
    const code = (p) => p.color + p.type;
    const dist = (a, b) => Math.abs(a.charCodeAt(0) - b.charCodeAt(0)) + Math.abs(+a[1] - +b[1]);
    let slides = [];
    if (state.animate && prevFen) {
      if (state.slides) slides = state.slides;
      else if (state.lastMove) {
        slides = [[state.lastMove.from, state.lastMove.to]];
        if (state.castleRook) slides.push([state.castleRook.from, state.castleRook.to]);
      }
    }

    const old = new Map([...this.piecesEl.children].map((img) => [img.dataset.square, img]));
    const placed = new Map(); // target square -> img
    const sliding = new Set();
    // 1. Pieces that haven't moved stay as they are.
    for (const t of targets) {
      const img = old.get(t.square);
      if (img && img.dataset.code === code(t)) {
        placed.set(t.square, img);
        old.delete(t.square);
      }
    }
    // 2. The pieces that moved glide (a pawn that promotes changes its image on the way).
    for (const [from, to] of slides) {
      const t = targets.find((x) => x.square === to);
      const img = old.get(from);
      if (!t || !img || placed.has(to)) continue;
      placed.set(to, img);
      old.delete(from);
      sliding.add(img);
    }
    // 3. Anything else that moved reuses the nearest image of the same piece; new ones are made.
    for (const t of targets) {
      if (placed.has(t.square)) continue;
      let best = null;
      for (const [sq, img] of old) {
        if (img.dataset.code === code(t) && (!best || dist(sq, t.square) < dist(best, t.square))) best = sq;
      }
      if (best) {
        placed.set(t.square, old.get(best));
        old.delete(best);
      } else {
        placed.set(t.square, this.makePiece());
      }
    }
    // 4. Captured pieces go.
    for (const img of old.values()) img.remove();

    for (const t of targets) {
      const img = placed.get(t.square);
      this.setPiece(img, t);
      const slide = sliding.has(img);
      img.classList.toggle("anim", slide);
      img.classList.toggle("slow", slide && !!state.slow);
      img.dataset.square = t.square;
      this.place(img, t.square);
      if (!img.isConnected) this.piecesEl.appendChild(img);
    }
  }

  /**
   * Same position: put every piece back on its own square. A piece dropped on a square the
   * host then rejected (an illegal or refused move) would otherwise stay where it was dropped.
   */
  snapPieces() {
    for (const img of this.piecesEl.children) {
      if (this.drag && this.drag.img === img) continue; // still being dragged
      this.place(img, img.dataset.square);
    }
  }

  makePiece() {
    const img = document.createElement("img");
    img.className = "pc";
    img.draggable = false;
    // If a remote theme image can't load (offline), fall back to the bundled pieces.
    img.onerror = () => {
      const { color, type } = img.dataset;
      if (img.src.endsWith(defaultPieceUrl(color, type).slice(2))) return;
      img.src = defaultPieceUrl(color, type);
    };
    return img;
  }

  /** Points an image at piece p (only touching src when the piece or the theme changed). */
  setPiece(img, p) {
    const url = PIECE_URL(p.color, p.type);
    img.dataset.code = p.color + p.type;
    img.dataset.color = p.color;
    img.dataset.type = p.type;
    if (img.dataset.url !== url) {
      img.dataset.url = url;
      img.src = url;
    }
  }

  drawAnnotations() {
    const engine = (this.state && this.state.arrows) || [];
    // A user arrow on the same squares as an engine arrow replaces it.
    const mine = new Set(this.userArrows.map((a) => a.from + a.to));
    const arrows = [...engine.filter((a) => !mine.has(a.from + a.to)), ...this.userArrows];
    this.arrowsEl.innerHTML = arrows.map((a) => this.arrowSvg(a)).join("");
    this.marksEl.innerHTML = this.userMarks
      .map((m) => {
        const { x, y } = this.xy(m.square);
        return `<div class="mark ${m.kind}" style="transform:translate(${x * 100}%,${y * 100}%)"></div>`;
      })
      .join("");
  }

  /**
   * One arrow. Knight moves bend at a right angle (long leg first, the way the knight
   * travels); everything else is straight. The shaft is a stroked path and the head a
   * triangle, in one group with one opacity so the overlapping parts don't darken.
   */
  arrowSvg({ from, to, kind = "best" }) {
    const a = this.xy(from);
    const b = this.xy(to);
    const x1 = a.x + 0.5, y1 = a.y + 0.5, x2 = b.x + 0.5, y2 = b.y + 0.5;
    const adx = Math.abs(x2 - x1), ady = Math.abs(y2 - y1);
    const knight = (adx === 1 && ady === 2) || (adx === 2 && ady === 1);
    const pts = [[x1, y1]];
    if (knight) pts.push(ady > adx ? [x1, y2] : [x2, y1]);
    pts.push([x2, y2]);
    // Direction of the last leg, for the head.
    const [px, py] = pts[pts.length - 2];
    const len = Math.hypot(x2 - px, y2 - py);
    const ux = (x2 - px) / len, uy = (y2 - py) / len;
    const head = 0.42, hw = 0.42, w = 0.17;
    const tip = [x2 - ux * 0.08, y2 - uy * 0.08];
    const base = [tip[0] - ux * head, tip[1] - uy * head];
    // Start a little off the centre of the origin square, along the first leg.
    const [qx, qy] = pts[1];
    const l0 = Math.hypot(qx - x1, qy - y1);
    pts[0] = [x1 + ((qx - x1) / l0) * 0.2, y1 + ((qy - y1) / l0) * 0.2];
    pts[pts.length - 1] = base;
    const nx = -uy, ny = ux;
    const f = (n) => n.toFixed(3);
    const shaft = pts.map((p, i) => `${i ? "L" : "M"}${f(p[0])} ${f(p[1])}`).join(" ");
    const headPts = [
      [base[0] + (nx * hw) / 2, base[1] + (ny * hw) / 2],
      tip,
      [base[0] - (nx * hw) / 2, base[1] - (ny * hw) / 2],
    ];
    return (
      `<g class="arrow ${kind}"><path d="${shaft}" stroke-width="${w}" stroke-linejoin="miter" fill="none"/>` +
      `<polygon points="${headPts.map((p) => p.map(f).join(",")).join(" ")}"/></g>`
    );
  }

  // ---- interaction ----
  clearSelection() {
    this.selected = null;
    this.el.querySelectorAll(".dot, .hl.sel").forEach((n) => n.remove());
  }

  select(square) {
    this.clearSelection();
    const targets = this.legalTargets(square);
    if (!targets.length) return false;
    this.selected = { square, targets };
    const mk = (sq, cls) => {
      const d = document.createElement("div");
      d.className = cls;
      const { x, y } = this.xy(sq);
      d.style.transform = `translate(${x * 100}%,${y * 100}%)`;
      this.hlEl.appendChild(d);
    };
    mk(square, "hl sel");
    const occupied = new Set(parseFen(this.fen).map((p) => p.square));
    for (const t of targets) mk(t, occupied.has(t) ? "dot capture" : "dot");
    return true;
  }

  tryMove(to) {
    const sel = this.selected;
    if (!sel || !sel.targets.includes(to)) return false;
    this.clearSelection();
    this.onMove({ from: sel.square, to });
    return true;
  }

  cancelDrag() {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    d.img.classList.remove("dragging");
    if (d.img.isConnected) this.place(d.img, d.sq);
  }

  /** Drawing colour from modifier keys: plain orange, Shift green, Ctrl red, Alt blue. */
  static annotationKind(e) {
    return e.shiftKey ? "green" : e.ctrlKey || e.metaKey ? "red" : e.altKey ? "blue" : "orange";
  }

  bindPointer() {
    let rightFrom = null;
    this.el.addEventListener("contextmenu", (e) => e.preventDefault());

    this.el.addEventListener("pointerdown", (e) => {
      if (!this.state) return;
      // Right button: draw an arrow (drag) or mark a square (click).
      if (e.button === 2) {
        e.preventDefault();
        this.cancelDrag();
        rightFrom = this.squareAt(e.clientX, e.clientY);
        if (rightFrom) this.el.setPointerCapture(e.pointerId);
        return;
      }
      if (e.button !== 0) return;
      this.clearAnnotations(); // a left click clears drawings, as on chess.com
      if (!this.state.interactive) return;
      const sq = this.squareAt(e.clientX, e.clientY);
      if (!sq) return;
      // Second click of click-click: move there if it's legal.
      if (this.selected && this.selected.square !== sq && this.tryMove(sq)) return;
      const img = this.piecesEl.querySelector(`[data-square="${sq}"]`);
      const wasSelected = !!(this.selected && this.selected.square === sq);
      if (!img || !(wasSelected || this.select(sq))) {
        this.clearSelection();
        return;
      }
      e.preventDefault();
      this.el.setPointerCapture(e.pointerId);
      this.drag = {
        sq, img, wasSelected, moved: false,
        rect: this.el.getBoundingClientRect(),
        startX: e.clientX, startY: e.clientY,
      };
    });

    this.el.addEventListener("pointermove", (e) => {
      const d = this.drag;
      if (!d) return;
      // A few pixels of wobble during a click is still a click, not a drag.
      if (!d.moved && Math.hypot(e.clientX - d.startX, e.clientY - d.startY) < 4) return;
      if (!d.moved) {
        d.moved = true;
        d.img.classList.add("dragging");
      }
      const size = d.rect.width / 8;
      const x = e.clientX - d.rect.left - size / 2;
      const y = e.clientY - d.rect.top - size / 2;
      d.img.style.transform = `translate(${(x / size) * 100}%, ${(y / size) * 100}%)`;
    });

    this.el.addEventListener("pointerup", (e) => {
      if (e.button === 2) {
        if (!rightFrom) return;
        const to = this.squareAt(e.clientX, e.clientY);
        const kind = Board.annotationKind(e);
        if (to === rightFrom) toggle(this.userMarks, (m) => m.square === to, { square: to, kind });
        else if (to) toggle(this.userArrows, (a) => a.from === rightFrom && a.to === to, { from: rightFrom, to, kind: "user " + kind });
        rightFrom = null;
        this.drawAnnotations();
        return;
      }
      const d = this.drag;
      if (!d) return;
      this.drag = null;
      d.img.classList.remove("dragging");
      if (d.moved) {
        const sq = this.squareAt(e.clientX, e.clientY);
        if (sq && sq !== d.sq && this.tryMove(sq)) return;
        this.place(d.img, d.sq); // dropped somewhere illegal: snap back and keep the dots
        return;
      }
      if (d.wasSelected) this.clearSelection(); // clicking the selected piece again deselects it
    });

    this.el.addEventListener("pointercancel", () => {
      rightFrom = null;
      this.cancelDrag();
    });
  }
}

/** Adds item, or removes it if the same one (same squares and colour) is already there. */
function toggle(list, match, item) {
  const i = list.findIndex(match);
  if (i < 0) return list.push(item);
  if (list[i].kind === item.kind) list.splice(i, 1);
  else list[i] = item;
}
