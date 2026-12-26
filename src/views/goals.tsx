import type { FC } from "hono/jsx";
import type { Goal } from "../goals.ts";
import { fmtDayShort, isoDate } from "../time.ts";

const Tick: FC<{ g: Goal; next: string }> = ({ g, next }) => (
  <form method="post" action={`/goals/${g.id}/done`} class="lg-goal__tickform" data-goal>
    <input type="hidden" name="done" value={g.done_at ? "0" : "1"} />
    <input type="hidden" name="next" value={next} />
    <button type="submit" class="lg-tick" role="checkbox" aria-checked={g.done_at ? "true" : "false"} aria-label={g.title}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4.5 12.5l5 5L19.5 7" fill="none" stroke="currentColor" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    </button>
  </form>
);

const CaseRef: FC<{ g: Goal }> = ({ g }) =>
  g.case_ref ? (
    <a class="govuk-link lg-goal__case" href={`/cases/${g.case_ref}`}>
      {g.case_ref}
      {g.case_title && g.case_title !== g.title ? <span class="lg-goal__casetitle"> {g.case_title}</span> : null}
    </a>
  ) : null;

export const GoalList: FC<{ goals: Goal[]; next: string; earlier?: boolean; today?: string }> = ({ goals, next, earlier, today = isoDate() }) => (
  <ul class={`lg-goals${earlier ? " lg-goals--earlier" : ""}`}>
    {goals.map((g) => (
      <li class={`lg-goal${g.done_at ? " lg-goal--done" : ""}`} id={`g-${g.id}`}>
        <Tick g={g} next={next} />
        <div class="lg-goal__body">
          <span class="lg-goal__title">{g.title}</span>
          <span class="lg-goal__meta">
            {earlier && <span class="lg-goal__day">{fmtDayShort(g.day)}</span>}
            <CaseRef g={g} />
          </span>
        </div>
        <div class="lg-goal__actions">
          {earlier ? (
            <form method="post" action={`/goals/${g.id}/move`} class="lg-inline-form">
              <input type="hidden" name="day" value={today} />
              <input type="hidden" name="next" value={next} />
              <button type="submit" class="lg-link-button govuk-link lg-small-action">
                Move to today<span class="govuk-visually-hidden">: {g.title}</span>
              </button>
            </form>
          ) : (
            <form method="post" action={`/goals/${g.id}/delete`} class="lg-inline-form">
              <input type="hidden" name="next" value={next} />
              <button type="submit" class="lg-link-button lg-goal__remove" aria-label={`Remove ${g.title}`} title="Remove">
                <svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
                  <path d="M6 6l12 12M18 6 6 18" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" />
                </svg>
              </button>
            </form>
          )}
        </div>
      </li>
    ))}
  </ul>
);

export const AddGoal: FC<{ day: string; next: string; error?: string; value?: string; label?: string }> = ({ day, next, error, value, label = "Add a goal" }) => (
  <form method="post" action="/goals" class={`lg-addgoal${error ? " govuk-form-group--error" : ""}`} novalidate>
    <input type="hidden" name="day" value={day} />
    <input type="hidden" name="next" value={next} />
    <label class="govuk-visually-hidden" for={`goal-${day}`}>
      {label}
    </label>
    {error && (
      <p id={`goal-${day}-error`} class="govuk-error-message">
        <span class="govuk-visually-hidden">Error:</span> {error}
      </p>
    )}
    <div class="lg-addgoal__row">
      <input
        class={`govuk-input lg-addgoal__input${error ? " govuk-input--error" : ""}`}
        id={`goal-${day}`}
        name="title"
        type="text"
        autocomplete="off"
        enterkeyhint="done"
        maxlength={300}
        placeholder={label}
        value={value ?? ""}
      />
      <button type="submit" class="govuk-button govuk-button--secondary lg-addgoal__button" data-module="govuk-button">
        Add
      </button>
    </div>
  </form>
);

export const GoalCount: FC<{ goals: Goal[] }> = ({ goals }) => {
  const done = goals.filter((g) => g.done_at).length;
  return (
    <span class="lg-goalcount" data-goal-count>
      {goals.length ? `${done} of ${goals.length} done` : ""}
    </span>
  );
};
