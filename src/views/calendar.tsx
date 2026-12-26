import type { FC } from "hono/jsx";
import { type DaySummary, daySummaries } from "../goals.ts";
import { fmtDay, isoDate, monthEnd, monthName, shiftDays, shiftMonths, weekdayOf } from "../time.ts";

export const monthOf = (q: string | undefined, fallback: string) => (q && /^\d{4}-(0[1-9]|1[0-2])$/.test(q) ? q : fallback.slice(0, 7));

const shiftMonth = (month: string, by: number) => shiftMonths(`${month}-01`, by).slice(0, 7);

export interface CalData {
  month: string;
  days: string[];
  summary: Map<string, DaySummary>;
}

export async function calData(month: string): Promise<CalData> {
  const first = `${month}-01`;
  const start = shiftDays(first, -((weekdayOf(first) + 6) % 7));
  const last = monthEnd(first);
  const days: string[] = [];
  for (let d = start; d <= last || days.length % 7; d = shiftDays(d, 1)) days.push(d);
  return { month, days, summary: await daySummaries(days[0], days[days.length - 1]) };
}

export const MiniCal: FC<{ data: CalData; selected?: string; monthHref: (m: string) => string }> = ({ data, selected, monthHref }) => {
  const today = isoDate();
  const [y, m] = data.month.split("-").map(Number);
  const weeks = Array.from({ length: data.days.length / 7 }, (_, i) => data.days.slice(i * 7, i * 7 + 7));
  return (
    <div class="lg-cal">
      <div class="lg-cal__head">
        <a class="govuk-link lg-cal__nav" href={monthHref(shiftMonth(data.month, -1))} aria-label="Previous month">
          &lsaquo;
        </a>
        <span class="lg-cal__month">{monthName(y, m)}</span>
        <a class="govuk-link lg-cal__nav" href={monthHref(shiftMonth(data.month, 1))} aria-label="Next month">
          &rsaquo;
        </a>
      </div>
      <table class="lg-cal__grid">
        <caption class="govuk-visually-hidden">{monthName(y, m)}</caption>
        <thead>
          <tr>
            {["M", "T", "W", "T", "F", "S", "S"].map((d) => (
              <th scope="col" aria-hidden="true">
                {d}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week) => (
            <tr>
              {week.map((d) => {
                const s = data.summary.get(d);
                const busy = s && (s.goals || s.notes || s.events);
                const cls = [
                  "lg-cal__day",
                  d.slice(0, 7) !== data.month && "lg-cal__day--other",
                  d === today && "lg-cal__day--today",
                  d === selected && "lg-cal__day--selected",
                  busy && "lg-cal__day--busy",
                ]
                  .filter(Boolean)
                  .join(" ");
                return (
                  <td>
                    <a class={cls} href={`/day/${d}`} aria-label={fmtDay(d)} aria-current={d === selected ? "date" : undefined}>
                      {Number(d.slice(8))}
                    </a>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};
