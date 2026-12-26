import { Hono } from "hono";
import { InputError } from "../cases.ts";
import { addGoal, deleteGoal, getGoal, moveGoal, setGoalDone } from "../goals.ts";
import { type Env, form, intParam, safeNext, wantsJson } from "../web.tsx";

export const goalRoutes = new Hono<Env>();

goalRoutes.post("/", async (c) => {
  const f = await form(c);
  const caseId = Number(f.case_id) || undefined;
  try {
    await addGoal({ title: f.title, day: f.day || undefined, caseId });
  } catch (e) {
    if (!(e instanceof InputError)) throw e;
  }
  return c.redirect(safeNext(f.next, "/#today"));
});

goalRoutes.post("/:id/done", async (c) => {
  const f = await form(c);
  const id = intParam(c);
  const done = f.done === "1";
  const ok = await setGoalDone(id, done);
  if (wantsJson(c)) {
    const g = ok ? await getGoal(id) : undefined;
    return c.json({ ok, done: Boolean(g?.done_at) }, ok ? 200 : 404);
  }
  return c.redirect(safeNext(f.next, "/#today"));
});

goalRoutes.post("/:id/move", async (c) => {
  const f = await form(c);
  await moveGoal(intParam(c), f.day || undefined);
  return c.redirect(safeNext(f.next, "/#today"));
});

goalRoutes.post("/:id/delete", async (c) => {
  const f = await form(c);
  await deleteGoal(intParam(c));
  return c.redirect(safeNext(f.next, "/#today"));
});
