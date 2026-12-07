// @vitest-environment jsdom
//
// Home's greeting hydrated with a mismatch (React #418): the server wrote "Good morning" (UTC) and the browser
// "Good afternoon" (Sydney). useClientNow keeps viewer-clock text off the server render entirely.
import React from "react";
import { renderToString } from "react-dom/server";
import { hydrateRoot } from "react-dom/client";
import { act } from "@testing-library/react";
import { describe, it, expect, vi, afterEach } from "vitest";
import { useClientNow } from "../use-client-now";

function Probe() {
  const now = useClientNow();
  return <h1>{now ? `hour ${now.getHours()}` : "waiting"}</h1>;
}

afterEach(() => vi.restoreAllMocks());

describe("useClientNow", () => {
  it("is null on the server, so no clock text is server-rendered", () => {
    expect(renderToString(<Probe />)).toContain("waiting");
  });

  it("hydrates the server markup without a mismatch, then shows the browser's clock", async () => {
    const container = document.createElement("div");
    container.innerHTML = renderToString(<Probe />);
    document.body.appendChild(container);
    const errors: unknown[] = [];
    await act(async () => {
      hydrateRoot(container, <Probe />, { onRecoverableError: (e) => errors.push(e) });
    });
    expect(errors).toEqual([]);
    expect(container.textContent).toBe(`hour ${new Date().getHours()}`);
    container.remove();
  });
});
