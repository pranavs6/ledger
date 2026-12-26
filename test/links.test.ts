import { describe, expect, it } from "vitest";
import { normaliseUrl, parseLink } from "../src/links.ts";

describe("normaliseUrl", () => {
  it("adds https and refuses other schemes", () => {
    expect(normaliseUrl("github.com/a/b/pull/1")).toBe("https://github.com/a/b/pull/1");
    expect(normaliseUrl("http://grafana.thinkeagle/d/x")).toBe("http://grafana.thinkeagle/d/x");
    expect(normaliseUrl("javascript:alert(1)")).toBeUndefined();
    expect(normaliseUrl("ftp://example.com/x")).toBeUndefined();
    expect(normaliseUrl("")).toBeUndefined();
  });
});

describe("parseLink", () => {
  it("reads owner, repo and number from a pull request", () => {
    const p = parseLink("https://github.com/nammayatri/nammayatri/pull/17526/files");
    expect(p).toMatchObject({ type: "pr", title: "nammayatri/nammayatri #17526", pr: { owner: "nammayatri", repo: "nammayatri", number: 17526 } });
  });

  it("names other GitHub pages", () => {
    expect(parseLink("https://github.com/a/b/issues/9").title).toBe("a/b issue #9");
    expect(parseLink("https://github.com/a/b/commit/0123456789abcdef").title).toBe("a/b commit 0123456");
    expect(parseLink("https://github.com/a/b/blob/main/src/x.ts").title).toBe("a/b: src/x.ts");
    expect(parseLink("https://github.com/a/b").type).toBe("github");
  });

  it("detects Kibana, Metabase and Grafana", () => {
    expect(parseLink("https://kibana.example.internal/app/discover#/?_a=x")).toMatchObject({ type: "kibana", title: "Kibana discover" });
    expect(parseLink("https://logs.example.com/app/discover#/x").type).toBe("kibana");
    expect(parseLink("https://metabase.example.internal/question/4182-stuck")).toMatchObject({ type: "metabase", title: "Metabase question 4182" });
    expect(parseLink("https://bi.example.com/dashboard/12").type).toBe("metabase");
    expect(parseLink("https://grafana.example.internal/d/abc/eta-accuracy?var-route=21G")).toMatchObject({ type: "grafana", title: "Grafana eta accuracy" });
    expect(parseLink("https://grafana.thinkeagle/explore?x=1").title).toBe("Grafana explore");
  });

  it("falls back to the host and last path part", () => {
    expect(parseLink("https://docs.example.com/runbooks/payment-outage")).toMatchObject({ type: "other", title: "docs.example.com: payment outage" });
    expect(parseLink("https://example.com/").title).toBe("example.com");
  });
});
