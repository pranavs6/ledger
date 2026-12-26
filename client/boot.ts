import { initAll } from "govuk-frontend";

initAll();

function setEditing(row: HTMLElement, editing: boolean): void {
  const view = row.querySelector<HTMLElement>(":scope [data-view]");
  const formEl = row.querySelector<HTMLFormElement>(":scope [data-edit]");
  const toggles = row.querySelectorAll<HTMLElement>("[data-edit-toggle]");
  if (!view || !formEl) return;
  view.hidden = editing;
  formEl.hidden = !editing;
  toggles.forEach((t) => (t.hidden = editing));
  if (editing) {
    const field = formEl.querySelector<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>("input:not([type=hidden]), textarea, select");
    field?.focus();
    if (field instanceof HTMLTextAreaElement) grow(field);
  } else {
    toggles[0]?.focus();
  }
}

document.addEventListener("click", (e) => {
  const target = e.target as HTMLElement;
  const toggle = target.closest<HTMLElement>("[data-edit-toggle]");
  const cancel = target.closest<HTMLElement>("[data-edit-cancel]");
  const opener = target.closest<HTMLElement>("[data-edit-open]");
  if (opener) {
    const wrap = document.querySelector<HTMLElement>(`[data-empty-field="${opener.dataset.editOpen}"]`);
    const row = wrap?.querySelector<HTMLElement>("[data-edit-row]");
    if (!wrap || !row) return;
    e.preventDefault();
    wrap.hidden = false;
    opener.hidden = true;
    setEditing(row, true);
    return;
  }
  const el = toggle ?? cancel;
  if (!el) return;
  const row = el.closest<HTMLElement>("[data-edit-row]");
  if (!row) return;
  e.preventDefault();
  const wrap = row.closest<HTMLElement>("[data-empty-field]");
  if (cancel && wrap) {
    setEditing(row, false);
    wrap.hidden = true;
    const back = document.querySelector<HTMLElement>(`[data-edit-open="${wrap.dataset.emptyField}"]`);
    if (back) {
      back.hidden = false;
      back.focus();
    }
    return;
  }
  setEditing(row, Boolean(toggle));
});

document.addEventListener("submit", (e) => {
  const formEl = e.target as HTMLFormElement;
  const message = formEl.dataset.confirm;
  if (message && !window.confirm(message)) {
    e.preventDefault();
    return;
  }
  if (formEl.hasAttribute("data-goal")) {
    e.preventDefault();
    void tickGoal(formEl);
  }
});

async function tickGoal(formEl: HTMLFormElement): Promise<void> {
  const input = formEl.querySelector<HTMLInputElement>("input[name=done]");
  const button = formEl.querySelector<HTMLButtonElement>("button");
  const item = formEl.closest<HTMLElement>(".lg-goal");
  if (!input || !button || !item) return formEl.submit();
  const done = input.value === "1";
  item.classList.toggle("lg-goal--done", done);
  button.setAttribute("aria-checked", String(done));
  input.value = done ? "0" : "1";
  countGoals(item);
  try {
    const res = await fetch(formEl.action, { method: "POST", body: new URLSearchParams({ done: done ? "1" : "0" }), headers: { Accept: "application/json" } });
    if (!res.ok) throw new Error(String(res.status));
  } catch {
    item.classList.toggle("lg-goal--done", !done);
    button.setAttribute("aria-checked", String(!done));
    input.value = done ? "1" : "0";
    countGoals(item);
  }
}

function countGoals(item: HTMLElement): void {
  const list = item.closest(".lg-goals");
  const box = item.closest("section");
  const count = box?.querySelector<HTMLElement>("[data-goal-count]");
  if (!list || !count || list.classList.contains("lg-goals--earlier")) return;
  const all = list.querySelectorAll(".lg-goal").length;
  const done = list.querySelectorAll(".lg-goal--done").length;
  count.textContent = all ? `${done} of ${all} done` : "";
}

document.querySelectorAll<HTMLDetailsElement>("details[data-remember]").forEach((d) => {
  const key = `ledger:open:${location.pathname}:${d.dataset.remember}`;
  const saved = localStorage.getItem(key);
  if (saved !== null) d.open = saved === "1";
  d.addEventListener("toggle", () => localStorage.setItem(key, d.open ? "1" : "0"));
});

function openTarget(): void {
  const id = location.hash.slice(1);
  const el = id ? document.getElementById(id) : null;
  if (el instanceof HTMLDetailsElement) el.open = true;
}
openTarget();
window.addEventListener("hashchange", openTarget);

let shut: HTMLDetailsElement[] = [];
window.addEventListener("beforeprint", () => {
  shut = [...document.querySelectorAll<HTMLDetailsElement>("details.lg-group:not([open])")];
  shut.forEach((d) => (d.open = true));
});
window.addEventListener("afterprint", () => {
  shut.forEach((d) => (d.open = false));
  shut = [];
});

function grow(t: HTMLTextAreaElement): void {
  t.style.height = "auto";
  t.style.height = `${Math.min(t.scrollHeight + 4, window.innerHeight * 0.7)}px`;
}

document.addEventListener("input", (e) => {
  const t = e.target;
  if (t instanceof HTMLTextAreaElement && t.hasAttribute("data-grow")) grow(t);
});

document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && t instanceof HTMLTextAreaElement && t.form) {
    e.preventDefault();
    t.form.requestSubmit();
  }
});

document.querySelectorAll<HTMLButtonElement>("[data-print]").forEach((b) => b.addEventListener("click", () => window.print()));

const hash = location.hash.slice(1);
if (hash.startsWith("e-")) document.getElementById(hash)?.classList.add("lg-chron__row--new");

const board = document.querySelector<HTMLElement>("[data-board]");
if (board) {
  board.classList.add("lg-board--live");
  let dragged: HTMLElement | null = null;
  let origin: HTMLElement | null = null;
  const lists = () => [...board.querySelectorAll<HTMLElement>("ol[data-status]")];

  const recount = () => {
    for (const l of lists()) {
      const col = l.closest(".lg-column");
      const n = l.querySelectorAll(".lg-card").length;
      const count = col?.querySelector("[data-count]");
      if (count) count.textContent = String(n);
      col?.querySelector(".lg-column__empty")?.toggleAttribute("hidden", n > 0);
    }
  };

  const save = async (card: HTMLElement, status: string, undo: () => void) => {
    const select = card.querySelector<HTMLSelectElement>("select[name=status]");
    if (select) select.value = status;
    recount();
    try {
      const res = await fetch(`/cases/${card.dataset.ref}/status`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      undo();
      recount();
    }
  };

  board.addEventListener("dragstart", (e) => {
    const card = (e.target as HTMLElement).closest<HTMLElement>(".lg-card");
    if (!card) return;
    dragged = card;
    origin = card.parentElement as HTMLElement;
    card.classList.add("lg-card--dragging");
    e.dataTransfer?.setData("text/plain", card.dataset.ref ?? "");
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  });

  board.addEventListener("dragover", (e) => {
    if (!dragged) return;
    const list = (e.target as HTMLElement).closest<HTMLElement>(".lg-column")?.querySelector<HTMLElement>("ol[data-status]");
    if (!list) return;
    e.preventDefault();
    for (const l of lists()) l.classList.toggle("lg-column__list--over", l === list);
  });

  board.addEventListener("drop", (e) => {
    e.preventDefault();
    const list = (e.target as HTMLElement).closest<HTMLElement>(".lg-column")?.querySelector<HTMLElement>("ol[data-status]");
    const card = dragged;
    const from = origin;
    if (!list || !card || !from || list === from) return;
    const next = card.nextElementSibling;
    list.prepend(card);
    void save(card, list.dataset.status ?? "", () => from.insertBefore(card, next));
  });

  board.addEventListener("dragend", () => {
    dragged?.classList.remove("lg-card--dragging");
    dragged = null;
    origin = null;
    for (const l of lists()) l.classList.remove("lg-column__list--over");
  });

  board.addEventListener("change", (e) => {
    const select = (e.target as HTMLElement).closest<HTMLSelectElement>(".lg-card__move select");
    const card = select?.closest<HTMLElement>(".lg-card");
    if (!select || !card) return;
    const from = card.parentElement as HTMLElement;
    const next = card.nextElementSibling;
    const list = lists().find((l) => (l.dataset.accepts ?? "").split(" ").includes(select.value));
    if (list) list.prepend(card);
    else card.remove();
    void save(card, select.value, () => from.insertBefore(card, next));
  });
}
