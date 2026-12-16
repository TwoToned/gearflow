// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook } from "@testing-library/react";

const h = vi.hoisted(() => ({ search: "", replace: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search),
  usePathname: () => "/projects",
  useRouter: () => ({ replace: h.replace, push: h.push }),
}));

import { useListUrlState } from "@/hooks/use-list-url-state";
import { rememberDefaultViewQuery, resetDefaultViewQueriesForTests } from "@/lib/list-default-view";
import { JOBS_SPEC } from "@/lib/list-views/jobs";

beforeEach(() => {
  h.search = "";
  h.replace.mockReset();
  h.push.mockReset();
  resetDefaultViewQueriesForTests();
});

describe("useListUrlState default view on open", () => {
  it("starts in a remembered default on the first render and replaces the URL once", () => {
    rememberDefaultViewQuery(JOBS_SPEC, "seg=booked");
    const { result } = renderHook(() => useListUrlState(JOBS_SPEC));
    expect(result.current.state.seg).toBe("booked");
    expect(h.replace).toHaveBeenCalledTimes(1);
    expect(h.replace.mock.calls[0][0]).toBe("/projects?seg=booked");
    expect(h.push).not.toHaveBeenCalled();
  });

  it("keeps non-list params when adding the default", () => {
    h.search = "tab=x";
    rememberDefaultViewQuery(JOBS_SPEC, "seg=booked");
    renderHook(() => useListUrlState(JOBS_SPEC));
    expect(h.replace.mock.calls[0][0]).toBe("/projects?tab=x&seg=booked");
  });

  it("never overrides a URL that already has list params", () => {
    h.search = "seg=active";
    rememberDefaultViewQuery(JOBS_SPEC, "seg=booked");
    const { result } = renderHook(() => useListUrlState(JOBS_SPEC));
    expect(result.current.state.seg).toBe("active");
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("uses the plain URL when no default is known", () => {
    const { result } = renderHook(() => useListUrlState(JOBS_SPEC));
    expect(result.current.state.seg).toBe(JOBS_SPEC.segments[0]);
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("does not bring the default back after the user clears the list", () => {
    rememberDefaultViewQuery(JOBS_SPEC, "seg=booked");
    const { result, rerender } = renderHook(() => useListUrlState(JOBS_SPEC));
    h.search = "seg=booked"; // the replace landed
    rerender();
    h.search = ""; // "Clear view"
    rerender();
    expect(result.current.state.seg).toBe(JOBS_SPEC.segments[0]);
    expect(h.replace).toHaveBeenCalledTimes(1);
  });
});
