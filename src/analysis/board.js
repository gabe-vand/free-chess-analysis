import { iconSvg } from "./icons.js";

const FILES = "abcdefgh";
const DEFAULT_PIECE_URL = (color, type) => `../img/pieces/${color}${type.toUpperCase()}.svg`;
let PIECE_URL = DEFAULT_PIECE_URL;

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
 * Interaction: drag or click-click. The host supplies legal targets and handles moves.
 */
export class Board {
  constructor(el, { legalTargets, onMove } = {}) {
    this.el = el;
    this.legalTargets = legalTargets || (() => []);
    this.onMove = onMove || (() => {});
    this.flipped = false;
    this.fen = null;
    this.selected = null;
    el.classList.add("board");
    el.innerHTML = `
      <div class="b-squares"></div>
      <div class="b-hl"></div>
      <div class="b-pieces"></div>
      <svg class="b-arrows" viewBox="0 0 8 8" preserveAspectRatio="none"></svg>
      <div class="b-badge"></div>`;
    this.squaresEl = el.querySelector(".b-squares");
    this.hlEl = el.querySelector(".b-hl");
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
    PIECE_URL = theme && theme.pieceUrl ? theme.pieceUrl : DEFAULT_PIECE_URL;
    this.el.classList.toggle("themed", !!(theme && theme.boardImage));
    this.squaresEl.style.backgroundImage = theme && theme.boardImage ? `url("${theme.boardImage}")` : "";
    const root = document.documentElement.style;
    if (theme && theme.light) {
      root.setProperty("--sq-light", theme.light);
      root.setProperty("--sq-dark", theme.dark);
    } else {
      root.removeProperty("--sq-light");
      root.removeProperty("--sq-dark");
    }
    if (this.state) this.render(this.state);
  }

  setFlipped(flipped) {
    this.flipped = flipped;
    this.drawSquares();
    if (this.state) this.render(this.state);
  }

  /**
   * state: { fen, lastMove:{from,to}, cls, arrows:[{from,to,kind}], animate:bool, interactive:bool, check:square }
   */
  render(state) {
    const prevFen = this.fen;
    this.state = state;
    this.fen = state.fen;
    this.clearSelection();

    // Highlights
    let hl = "";
    const addHl = (sq, cls) => {
      const { x, y } = this.xy(sq);
      hl += `<div class="hl ${cls}" style="transform:translate(${x * 100}%,${y * 100}%)"></div>`;
    };
    if (state.lastMove) {
      const tone = state.cls ? `cls-${state.cls}` : "plain";
      addHl(state.lastMove.from, `last ${tone}`);
      addHl(state.lastMove.to, `last ${tone}`);
    }
    if (state.check) addHl(state.check, "check");
    this.hlEl.innerHTML = hl;

    // Pieces
    const pieces = parseFen(state.fen);
    this.piecesEl.innerHTML = "";
    for (const p of pieces) {
      const img = document.createElement("img");
      img.className = "pc";
      img.draggable = false;
      img.src = PIECE_URL(p.color, p.type);
      // If a remote theme image can't load (offline), fall back to the bundled pieces.
      img.onerror = () => {
        img.onerror = null;
        img.src = DEFAULT_PIECE_URL(p.color, p.type);
      };
      img.dataset.square = p.square;
      img.dataset.color = p.color;
      this.place(img, p.square);
      this.piecesEl.appendChild(img);
    }

    // Slide the moved piece in from its origin square.
    if (state.animate && state.lastMove && prevFen) {
      const img = this.piecesEl.querySelector(`[data-square="${state.lastMove.to}"]`);
      if (img) {
        this.place(img, state.lastMove.from);
        img.getBoundingClientRect();
        img.classList.add("anim");
        this.place(img, state.lastMove.to);
        // Castling: also slide the rook.
        if (state.castleRook) {
          const rook = this.piecesEl.querySelector(`[data-square="${state.castleRook.to}"]`);
          if (rook) {
            this.place(rook, state.castleRook.from);
            rook.getBoundingClientRect();
            rook.classList.add("anim");
            this.place(rook, state.castleRook.to);
          }
        }
      }
    }

    // Arrows
    this.arrowsEl.innerHTML = (state.arrows || []).map((a) => this.arrowSvg(a)).join("");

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

  arrowSvg({ from, to, kind = "best" }) {
    const a = this.xy(from);
    const b = this.xy(to);
    const x1 = a.x + 0.5, y1 = a.y + 0.5, x2 = b.x + 0.5, y2 = b.y + 0.5;
    const dx = x2 - x1, dy = y2 - y1;
    const len = Math.hypot(dx, dy);
    const ux = dx / len, uy = dy / len;
    const head = 0.42, w = 0.16, hw = 0.38;
    const sx = x1 + ux * 0.18, sy = y1 + uy * 0.18;
    const ex = x2 - ux * head, ey = y2 - uy * head;
    const px = -uy, py = ux;
    const pts = [
      [sx + px * w / 2, sy + py * w / 2],
      [ex + px * w / 2, ey + py * w / 2],
      [ex + px * hw / 2, ey + py * hw / 2],
      [x2 - ux * 0.06, y2 - uy * 0.06],
      [ex - px * hw / 2, ey - py * hw / 2],
      [ex - px * w / 2, ey - py * w / 2],
      [sx - px * w / 2, sy - py * w / 2],
    ];
    return `<polygon class="arrow ${kind}" points="${pts.map((p) => p.map((n) => n.toFixed(3)).join(",")).join(" ")}"/>`;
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
    if (!sel) return false;
    if (!sel.targets.includes(to)) return false;
    this.clearSelection();
    this.onMove({ from: sel.square, to });
    return true;
  }

  bindPointer() {
    let drag = null;
    this.el.addEventListener("pointerdown", (e) => {
      if (!this.state || !this.state.interactive || e.button !== 0) return;
      const sq = this.squareAt(e.clientX, e.clientY);
      if (!sq) return;
      if (this.selected && this.tryMove(sq)) return;
      const img = this.piecesEl.querySelector(`[data-square="${sq}"]`);
      if (!img || !this.select(sq)) {
        this.clearSelection();
        return;
      }
      e.preventDefault();
      this.el.setPointerCapture(e.pointerId);
      const rect = this.el.getBoundingClientRect();
      drag = { sq, img, rect, moved: false };
      img.classList.add("dragging");
    });
    this.el.addEventListener("pointermove", (e) => {
      if (!drag) return;
      const { rect, img } = drag;
      const size = rect.width / 8;
      const x = e.clientX - rect.left - size / 2;
      const y = e.clientY - rect.top - size / 2;
      img.style.transform = `translate(${(x / size) * 100}%, ${(y / size) * 100}%)`;
      drag.moved = true;
    });
    const end = (e) => {
      if (!drag) return;
      const d = drag;
      drag = null;
      d.img.classList.remove("dragging");
      const sq = this.squareAt(e.clientX, e.clientY);
      if (d.moved && sq && sq !== d.sq && this.tryMove(sq)) return;
      this.place(d.img, d.sq);
      if (d.moved && sq !== d.sq) this.clearSelection();
    };
    this.el.addEventListener("pointerup", end);
    this.el.addEventListener("pointercancel", end);
  }
}
