/* AW-EXPLORE (P19.11) prototypes: sample data, a tiny screen switcher and a fake study session.
   Throwaway code for wobbblefoot's choice; not app code. Nothing here schedules anything:
   the "intervals" are fixed sample text. All HTML is built from the constants in this file. */
"use strict";

window.Proto = (() => {
  const D = {
    total: 14,
    review: 9,
    fresh: 5,
    minutes: 3,
    streak: 12,
    decks: [
      {
        name: "Biology",
        counts: [1, 0, 3],
        children: [{ name: "Cells", counts: [1, 0, 3] }],
      },
      { name: "Default", counts: [0, 0, 0] },
      {
        name: "Japanese",
        counts: [2, 0, 4],
        children: [
          { name: "Kanji", counts: [0, 0, 0] },
          { name: "Vocab N5", counts: [2, 0, 4] },
        ],
      },
      { name: "Spanish", counts: [2, 0, 2] },
    ],
    deck: {
      name: "Japanese",
      about: "The N4 list from the textbook, plus anything I meet in the wild. Review daily; add new words on Sundays.",
      counts: [2, 0, 4],
      minutes: 1,
      coming: [6, 9, 4, 11, 7, 3, 8],
    },
    session: "Spanish › Vocabulary",
    cards: [
      { q: "el perro", a: "the dog", ex: "El perro duerme en el sofá.", iv: ["1 min", "6 min", "10 min", "4 days"] },
      { q: "la manzana", a: "the apple", ex: "Como una manzana cada día.", iv: ["1 min", "6 min", "10 min", "4 days"] },
      { q: "gracias", a: "thank you", ex: "Gracias por tu ayuda.", iv: ["1 min", "6 min", "10 min", "4 days"] },
      { q: "el libro", a: "the book", ex: "Este libro es muy bueno.", iv: ["10 min", "2 days", "5 days", "9 days"] },
      { q: "correr", a: "to run", ex: "Me gusta correr por la mañana.", iv: ["10 min", "3 days", "7 days", "12 days"] },
      { q: "la ventana", a: "the window", ex: "Abre la ventana, por favor.", iv: ["10 min", "2 days", "6 days", "11 days"] },
    ],
    answers: ["Again", "Hard", "Good", "Easy"],
    /* 12 weeks of activity, oldest first; the last cell is today. */
    heat: "3102210430022134102303412002314210331204402113230124301242031123044102312240312031220",
  };

  const S = { view: "today", phase: "q", i: 0, given: [], done: 0, at: 0 };
  let dir;
  let app;
  let last = { view: null, i: -1 };
  let first = true;

  const ICONS = {
    today: '<rect x="3" y="4" width="18" height="18" rx="3"/><path d="M16 2v4M8 2v4M3 10h18"/><path d="m9 16 2 2 4-4"/>',
    decks: '<path d="m12 3 9 4.5-9 4.5-9-4.5L12 3Z"/><path d="m3 12 9 4.5 9-4.5"/><path d="m3 16.5 9 4.5 9-4.5"/>',
    browse: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
    stats: '<path d="M4 4v16h16"/><path d="M9 16v-4M13 16V8M17 16v-6"/>',
    plus: '<path d="M5 12h14M12 5v14"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
    undo: '<path d="M4 8v5h5"/><path d="M20 17a8 8 0 0 0-13.7-5.6L4 13"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
  };
  const icon = (name, size = 16) =>
    `<svg class="icon" width="${size}" height="${size}" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;

  const h = {
    icon,
    greeting() {
      return "Good morning";
    },
    left() {
      return D.total - S.done;
    },
    sidebar(active) {
      const items = [
        ["today", "Today"],
        ["decks", "Decks"],
        ["browse", "Browse"],
        ["stats", "Statistics"],
      ];
      return `<nav class="sidebar" aria-label="Main">${items
        .map(
          ([id, label]) =>
            `<a href="#" data-go="${id === "today" ? "today" : id === "decks" ? "deck" : ""}"${
              id === active ? ' aria-current="page"' : ""
            }>${icon(id)}<span>${label}</span></a>`,
        )
        .join("")}</nav>`;
    },
    heat(extraToday = 0) {
      const cells = [...D.heat.padEnd(84, "1").slice(0, 84)].map(Number);
      if (extraToday) cells[cells.length - 1] = Math.min(4, cells[cells.length - 1] + extraToday);
      return `<div class="heat" role="img" aria-label="Activity in the last 12 weeks">${cells
        .map((l) => `<i data-l="${l}"></i>`)
        .join("")}</div>`;
    },
    ring(done, total, size = 44, width = 6) {
      const r = (size - width) / 2;
      const c = 2 * Math.PI * r;
      const off = c * (1 - (total ? done / total : 0));
      return `<svg class="ring" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" style="--ring-w:${width}" role="img" aria-label="${done} of ${total} done"><circle class="track" cx="${
        size / 2
      }" cy="${size / 2}" r="${r}"/><circle class="value" cx="${size / 2}" cy="${
        size / 2
      }" r="${r}" stroke-dasharray="${c}" stroke-dashoffset="${off}"/></svg>`;
    },
    flatDecks() {
      return D.decks.flatMap((d) => [{ ...d, depth: 0 }, ...(d.children || []).map((c) => ({ ...c, depth: 1 }))]);
    },
    card() {
      return D.cards[Math.min(S.i, D.cards.length - 1)];
    },
    kinds: ["again", "hard", "good", "easy"],
    /* The undo chip lives for five seconds after an answer and survives re-renders:
       returns the style that resumes its fade where it was, or null once it has gone. */
    undoLife() {
      const age = Date.now() - S.at;
      return S.given.length && age < 5000 ? `animation-delay:-${age}ms` : null;
    },
    plural: (n, one, many) => `${n} ${n === 1 ? one : many}`,
  };

  function render() {
    const viewChanged = last.view !== S.view;
    const cardChanged = last.i !== S.i;
    document.documentElement.dataset.view = S.view;
    app.innerHTML = dir.views[S.view](S, D, h);
    if (viewChanged) {
      app.dataset.enter = "";
      clearTimeout(render.t);
      render.t = setTimeout(() => delete app.dataset.enter, 900);
      window.scrollTo(0, 0);
    }
    const card = app.querySelector("[data-card]");
    if (card && (cardChanged || viewChanged)) card.dataset.fresh = "";
    last = { view: S.view, i: S.i };
    bar();
    // After a screen change the main action takes focus, so Enter and Space act on it at once.
    // Not on first load: a page that opens with a focus ring reads as a mistake.
    if (viewChanged && !first) app.querySelector("[data-autofocus]")?.focus({ preventScroll: true });
    first = false;
    dir.after?.(app, S);
  }

  function bar() {
    const el = document.querySelector(".proto-bar");
    const views = [
      ["today", "Today"],
      ["deck", "Deck"],
      ["study", "Study"],
      ["done", "End"],
    ];
    el.innerHTML =
      `<a href="index.html">All versions</a><span class="sep"></span><strong>${dir.name}</strong>` +
      views
        .map(([v, l]) => `<button data-jump="${v}" aria-current="${S.view === v}">${l}</button>`)
        .join("") +
      `<span class="sep"></span><button data-act="theme">${
        document.documentElement.dataset.theme === "dark" ? "Light" : "Dark"
      }</button>` +
      // A version may add its own switches to the bar (the mix page does).
      (dir.bar ? dir.bar() : "");
  }

  function go(view) {
    if (view === "study") {
      S.phase = "q";
      S.i = 0;
      S.given = [];
    }
    S.view = view;
    render();
  }
  function reveal() {
    if (S.view !== "study" || S.phase !== "q") return;
    S.phase = "a";
    render();
  }
  function answer(n) {
    if (S.view !== "study" || S.phase !== "a") return;
    S.given.push(n);
    S.at = Date.now();
    S.i += 1;
    S.phase = "q";
    if (S.i >= D.cards.length) {
      S.done = Math.min(D.total, S.done + D.cards.length);
      S.view = "done";
    }
    render();
  }
  function undo() {
    if (!S.given.length) return;
    if (S.view === "done") {
      S.done = Math.max(0, S.done - D.cards.length);
      S.view = "study";
    }
    S.given.pop();
    S.at = 0;
    S.i = S.given.length;
    S.phase = "a";
    render();
  }
  function theme(next) {
    const root = document.documentElement;
    root.dataset.theme = next || (root.dataset.theme === "dark" ? "light" : "dark");
    bar();
  }

  function onClick(e) {
    const t = e.target.closest("[data-go],[data-act],[data-jump]");
    if (!t) return;
    e.preventDefault();
    if (t.dataset.jump) return jump(t.dataset.jump);
    if (t.dataset.go) return go(t.dataset.go);
    const [act, arg] = (t.dataset.act || "").split(":");
    if (act === "reveal") reveal();
    else if (act === "answer") answer(Number(arg));
    else if (act === "undo") undo();
    else if (act === "theme") theme();
    else dir.act?.(act, arg, bar);
  }
  /* The prototype bar jumps straight to a state, for looking around and for screenshots. */
  function jump(view) {
    if (view === "done") {
      S.given = D.cards.map((_, i) => (i === 1 ? 0 : i === 4 ? 3 : 2));
      S.i = D.cards.length;
      S.done = D.cards.length;
      S.view = "done";
      return render();
    }
    go(view);
  }
  function onKey(e) {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (S.view === "study") {
      if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        S.phase === "q" ? reveal() : answer(2);
      } else if (S.phase === "a" && e.key >= "1" && e.key <= "4") answer(Number(e.key) - 1);
      else if (e.key === "z" || e.key === "u") undo();
      else if (e.key === "Escape") go("today");
    } else if (S.view === "done" && (e.key === "z" || e.key === "u")) undo();
    else if (e.key === "Escape" && S.view !== "today") go("today");
  }

  function start(direction) {
    dir = direction;
    app = document.getElementById("app");
    const q = new URLSearchParams(location.search);
    const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
    document.documentElement.dataset.theme = q.get("theme") || (prefersDark ? "dark" : "light");
    document.addEventListener("click", onClick);
    document.addEventListener("keydown", onKey);
    // ?view=study&card=3&phase=a pins a state for screenshots.
    const view = q.get("view");
    if (view === "done") jump("done");
    else {
      if (view && dir.views[view]) S.view = view;
      const n = Math.max(0, Math.min(D.cards.length - 1, Number(q.get("card")) || 0));
      S.i = n;
      S.given = D.cards.slice(0, n).map((_, i) => (i === 1 ? 0 : 2));
      if (q.get("phase") === "a") S.phase = "a";
      render();
    }
    window.__ready = true;
  }

  return { start, D, S };
})();
