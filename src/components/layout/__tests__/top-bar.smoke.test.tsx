// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

/** The top bar renders the real trail, names the record via PageMeta, and sets document.title from it. */

const push = vi.fn();
let pathname = "/projects/cm1abcdefghijklmnopqrstuv";
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }), usePathname: () => pathname }));
vi.mock("@/lib/use-platform-name", () => ({ usePlatformName: () => "RVLT Flow" }));
vi.mock("@/components/ui/sidebar", () => ({ SidebarTrigger: () => <button>toggle</button> }));
vi.mock("@/components/layout/command-search", () => ({ CommandSearch: () => <button>search</button> }));
vi.mock("@/components/layout/notifications", () => ({ Notifications: () => <button>bell</button> }));

import { TopBar } from "@/components/layout/top-bar";
import { BreadcrumbProvider } from "@/components/layout/breadcrumbs";
import { PageMeta } from "@/components/layout/page-meta";
import { useOwnPhoneHead } from "@/components/layout/shell-header";

const renderBar = (title?: string) =>
  render(
    <BreadcrumbProvider>
      <TopBar />
      <PageMeta title={title} />
    </BreadcrumbProvider>,
  );

beforeEach(() => {
  push.mockClear();
  pathname = "/projects/cm1abcdefghijklmnopqrstuv";
});

describe("TopBar phone header (identity line + Page actions, one page-context mechanism)", () => {
  it("a page publishes its identity line and ⋯ through PageMeta; the menu runs the page's LATEST handler; both clear on unmount", async () => {
    const calls: string[] = [];
    const Page = ({ tag }: { tag: string }) => (
      <PageMeta
        title="#2341 Hilton gala"
        identity="Equipment · Confirmed · 12 – 14 Nov"
        menu={{ items: [{ key: "edit", label: "Edit job", group: "edit", onSelect: () => void calls.push(tag) }] }}
      />
    );
    const tree = (tag: string | null) => (
      <BreadcrumbProvider>
        <TopBar />
        {tag && <Page tag={tag} />}
      </BreadcrumbProvider>
    );
    const { rerender } = render(tree("first"));
    expect(screen.getByTestId("phone-identity").textContent).toBe("Equipment · Confirmed · 12 – 14 Nov");
    rerender(tree("second")); // same signature, new closure: the menu must run THIS one
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Page actions" }));
    await user.click(await screen.findByText("Edit job"));
    expect(calls).toEqual(["second"]);
    rerender(tree(null));
    expect(screen.queryByTestId("phone-identity")).toBeNull();
    expect(screen.queryByRole("button", { name: "Page actions" })).toBeNull();
  }, 30_000);

  it("a page with no identity or menu shows neither", () => {
    renderBar("Pippin");
    expect(screen.queryByTestId("phone-identity")).toBeNull();
    expect(screen.queryByRole("button", { name: "Page actions" })).toBeNull();
  });
});

describe("TopBar trail", () => {
  it("shows Jobs › the record name (a link, then ink) and titles the tab from it", () => {
    renderBar("#2341 Hilton gala");
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    const link = nav.querySelector("a")!;
    expect(link.textContent).toBe("Jobs");
    expect(link.getAttribute("href")).toBe("/projects");
    expect(nav.querySelector('[aria-current="page"]')!.textContent).toBe("#2341 Hilton gala");
    expect(document.title).toBe("#2341 Hilton gala — RVLT Flow");
    fireEvent.click(link);
    expect(push).toHaveBeenCalledWith("/projects");
  });

  it("keeps the tab title when the streamed root metadata rewrites <title> after hydration", async () => {
    renderBar("#2341 Hilton gala");
    let el = document.head.querySelector("title");
    if (!el) { el = document.createElement("title"); document.head.appendChild(el); }
    el.textContent = "RVLT Flow — Asset & Rental Management"; // what Next's streamed generateMetadata writes
    await new Promise((r) => setTimeout(r, 0)); // MutationObserver callbacks run as a microtask
    expect(document.title).toBe("#2341 Hilton gala — RVLT Flow");
  });

  it("never prints the raw id while the record is still loading", () => {
    renderBar(undefined);
    expect(document.body.textContent).not.toContain("cm1abcdefghijklmnopqrstuv");
  });

  it("a module root is a single ink crumb (Home, not Dashboard)", () => {
    pathname = "/dashboard";
    renderBar();
    const nav = screen.getByRole("navigation", { name: "Breadcrumb" });
    expect(nav.querySelectorAll("a").length).toBe(0);
    expect(nav.textContent).toBe("Home");
  });

  it("a page with its own phone head hides the shell top bar on a phone (one head, not two) until it unmounts", () => {
    const OwnHead = ({ active }: { active: boolean }) => {
      useOwnPhoneHead(active);
      return null;
    };
    const tree = (mounted: boolean, active = true) => (
      <BreadcrumbProvider>
        <TopBar />
        {mounted && <OwnHead active={active} />}
      </BreadcrumbProvider>
    );
    const { container, rerender } = render(tree(true));
    const header = () => container.querySelector("header")!;
    expect(header().className).toContain("max-md:hidden");
    rerender(tree(true, false)); // desktop: the page renders the standard header, so the bar is back
    expect(header().className).not.toContain("max-md:hidden");
    rerender(tree(true));
    rerender(tree(false));
    expect(header().className).not.toContain("max-md:hidden");
  });
});

/**
 * The browser strips and collapses whitespace when `document.title` is READ, so a name with a stray space never reads
 * back as written. Comparing the two rewrote the title from its own observer for ever and froze the tab.
 */
describe("TopBar tab title with stray whitespace in the record's name", () => {
  const WRITE_CAP = 25;
  let writes = 0;

  beforeEach(() => {
    // Count the writes, and drop them past the cap: an endless microtask loop would hang the run instead of failing it.
    writes = 0;
    const native = Object.getOwnPropertyDescriptor(Document.prototype, "title")!;
    Object.defineProperty(document, "title", {
      configurable: true,
      get: () => native.get!.call(document),
      set: (value: string) => {
        writes++;
        if (writes <= WRITE_CAP) native.set!.call(document, value);
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(document, "title");
  });

  it.each([
    ["a trailing space", "Haze Machine "],
    ["a leading space", " Haze Machine"],
    ["a doubled space", "Haze  Machine"],
    ["a tab and a line break", "Haze\t\nMachine"],
  ])("settles with %s, and still wins over the streamed root metadata", async (_case, name) => {
    renderBar(name);
    await new Promise((r) => setTimeout(r, 0));
    expect(document.title).toBe("Haze Machine — RVLT Flow");
    expect(writes).toBeLessThanOrEqual(2);

    document.head.querySelector("title")!.textContent = "RVLT Flow — Asset & Rental Management";
    await new Promise((r) => setTimeout(r, 0));
    expect(document.title).toBe("Haze Machine — RVLT Flow");
    expect(writes).toBeLessThanOrEqual(4);
  });
});
