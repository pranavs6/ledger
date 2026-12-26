export type LinkType = "pr" | "github" | "kibana" | "metabase" | "grafana" | "other";

export const LINK_TYPE_NAMES: Record<LinkType, string> = {
  pr: "Pull request",
  github: "GitHub",
  kibana: "Kibana",
  metabase: "Metabase",
  grafana: "Grafana",
  other: "Link",
};

export interface ParsedLink {
  url: string;
  type: LinkType;
  title: string;
  detail: string;
  pr?: { owner: string; repo: string; number: number };
}

export function normaliseUrl(input: string): string | undefined {
  let s = input.trim();
  if (!s) return;
  if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = `https://${s}`;
  try {
    const u = new URL(s);
    if (u.protocol !== "http:" && u.protocol !== "https:") return;
    if (!u.hostname.includes(".") && u.hostname !== "localhost" && !/^[a-z0-9-]+$/i.test(u.hostname)) return;
    return u.toString();
  } catch {
    return;
  }
}

export function parseLink(url: string): ParsedLink {
  const u = new URL(url);
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const parts = u.pathname.split("/").filter(Boolean);
  const shortPath = (u.pathname + u.search).replace(/\/$/, "");
  const detail = host + (shortPath.length > 1 ? shortPath : "");

  if (host === "github.com" && parts.length >= 2) {
    const [owner, repo, section, id] = parts;
    if (section === "pull" && /^\d+$/.test(id ?? "")) {
      const number = Number(id);
      return { url, type: "pr", title: `${owner}/${repo} #${number}`, detail: `${owner}/${repo}`, pr: { owner, repo, number } };
    }
    if (section === "issues" && /^\d+$/.test(id ?? "")) {
      return { url, type: "github", title: `${owner}/${repo} issue #${id}`, detail: `${owner}/${repo}` };
    }
    if (section === "commit" && id) {
      return { url, type: "github", title: `${owner}/${repo} commit ${id.slice(0, 7)}`, detail: `${owner}/${repo}` };
    }
    if ((section === "blob" || section === "tree") && parts.length > 4) {
      return { url, type: "github", title: `${owner}/${repo}: ${parts.slice(4).join("/")}`, detail: `${owner}/${repo} at ${parts[3]}` };
    }
    return { url, type: "github", title: `${owner}/${repo}`, detail };
  }

  const kibana = host.includes("kibana") || /\/app\/(discover|kibana|dashboards|logs)/.test(u.pathname);
  if (kibana) {
    const app = /\/app\/([a-z]+)/.exec(u.pathname)?.[1];
    return { url, type: "kibana", title: app ? `Kibana ${app}` : "Kibana", detail: host };
  }

  const metabase = host.includes("metabase") || /^\/(question|dashboard|model)\/\d+/.test(u.pathname);
  if (metabase) {
    const m = /\/(question|dashboard|model)\/(\d+)/.exec(u.pathname);
    return { url, type: "metabase", title: m ? `Metabase ${m[1]} ${m[2]}` : "Metabase", detail: host };
  }

  const grafana = host.includes("grafana") || /^\/(d|explore|alerting)(\/|$)/.test(u.pathname);
  if (grafana) {
    if (parts[0] === "d" && parts[2]) return { url, type: "grafana", title: `Grafana ${parts[2].replace(/-/g, " ")}`, detail: host };
    if (parts[0] === "explore") return { url, type: "grafana", title: "Grafana explore", detail: host };
    return { url, type: "grafana", title: "Grafana", detail: host };
  }

  const last = decodeURIComponent(parts.at(-1) ?? "").replace(/[-_]+/g, " ").trim();
  return { url, type: "other", title: last && last.length < 60 ? `${host}: ${last}` : host, detail };
}
