"use client";

import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ActionMenuSpec } from "@/lib/primitives/types";

/**
 * What a page publishes to the PHONE header (shell prototype `phoneheadHtml`): an identity line under
 * the title (`Equipment · Confirmed · 12 – 14 Nov`) and the page's ⋯ (`Page actions`). ONE mechanism for
 * every page (`usePhoneHeader`, or the same two props on `<PageMeta>`), never a per-page copy.
 *
 * A page re-publishes on every render so its menu closures stay current, which would re-render the
 * header on every page render if the menu were React state. So the menu lives in a REF (read at the
 * header's render and at click time) and only a cheap SIGNATURE (the identity line plus the menu's
 * item keys and labels) is state: the header re-renders exactly when something it can show changed,
 * and the page never re-renders from it (it consumes the stable setter context only).
 */
interface PublishedHeader {
  identity?: string;
  menu?: ActionMenuSpec;
}

interface HeaderValue {
  identity: string | undefined;
  /** The latest published menu (a ref read: stale-free because the page republishes each render). */
  getMenu: () => ActionMenuSpec | undefined;
}

type Publish = (next: PublishedHeader | null) => void;

const HeaderValueContext = createContext<HeaderValue>({ identity: undefined, getMenu: () => undefined });
const PublishContext = createContext<Publish | null>(null);
/** How many mounted pages render their OWN phone head (the job page, the warehouse job): > 0 hides the shell's. */
const OwnHeadCountContext = createContext(0);
const OwnHeadSetterContext = createContext<((delta: 1 | -1) => void) | null>(null);

/** A menu's identity for change detection: its item keys, labels and shortcuts, one level of children. */
function menuSignature(menu: ActionMenuSpec | undefined): string {
  if (!menu) return "";
  const one = (i: ActionMenuSpec["items"][number]): string => `${i.key}:${i.label}:${i.group}:${i.danger ? "!" : ""}${i.children ? `[${i.children.map(one).join(",")}]` : ""}`;
  return menu.items.map(one).join("|");
}

export function ShellHeaderProvider({ children }: { children: React.ReactNode }) {
  const menuRef = useRef<ActionMenuSpec | undefined>(undefined);
  const [sig, setSig] = useState<{ identity: string | undefined; menu: string }>({ identity: undefined, menu: "" });
  const publish = useMemo<Publish>(
    () => (next) => {
      menuRef.current = next?.menu;
      const identity = next?.identity;
      const menu = menuSignature(next?.menu);
      setSig((prev) => (prev.identity === identity && prev.menu === menu ? prev : { identity, menu }));
    },
    [],
  );
  // The value changes only with the signature; `getMenu` reads the ref, so it is always the latest spec.
  const value = useMemo<HeaderValue>(() => ({ identity: sig.identity, getMenu: () => menuRef.current }), [sig]);
  const [ownHeads, setOwnHeads] = useState(0);
  const bumpOwnHeads = useMemo(() => (delta: 1 | -1) => setOwnHeads((n) => Math.max(0, n + delta)), []);
  return (
    <PublishContext.Provider value={publish}>
      <OwnHeadSetterContext.Provider value={bumpOwnHeads}>
        <OwnHeadCountContext.Provider value={ownHeads}>
          <HeaderValueContext.Provider value={value}>{children}</HeaderValueContext.Provider>
        </OwnHeadCountContext.Provider>
      </OwnHeadSetterContext.Provider>
    </PublishContext.Provider>
  );
}

/**
 * A page publishes its phone-header identity line and ⋯ menu. Cleared when the page unmounts so the
 * next page never inherits them. `undefined` (still loading) publishes nothing.
 */
export function usePhoneHeader(header: PublishedHeader): void {
  const publish = useContext(PublishContext);
  // Every render: the menu's closures must be the page's latest. Cheap: the provider only re-renders on a signature change.
  useEffect(() => {
    // A page that has nothing to say (`<PageMeta title>` alone) leaves what another publisher on the page set.
    if (header.identity === undefined && header.menu === undefined) return;
    publish?.({ identity: header.identity, menu: header.menu });
  });
  useEffect(() => () => publish?.(null), [publish]);
}

/**
 * A page that renders its OWN phone head (back chevron, title, identity, ⋯ — prototype `.phonehead`) claims the
 * phone's top row while `active`, so the shell's top bar hides on a phone: ONE head, never two stacked
 * (the job page and the warehouse job). Released on unmount or when `active` turns false (e.g. desktop).
 */
export function useOwnPhoneHead(active: boolean): void {
  const bump = useContext(OwnHeadSetterContext);
  useEffect(() => {
    if (!active || !bump) return;
    bump(1);
    return () => bump(-1);
  }, [active, bump]);
}

/** True while a mounted page renders its own phone head (the top bar hides itself on a phone). */
export function usePageOwnsPhoneHead(): boolean {
  return useContext(OwnHeadCountContext) > 0;
}

type Item = ActionMenuSpec["items"][number];

/** An item whose handler looks the page's CURRENT item up by key at click time, so a stale render can never run an old closure. */
function delegating(item: Item, latest: () => Item[] | undefined): Item {
  const find = (): Item | undefined => latest()?.find((i) => i.key === item.key);
  return {
    ...item,
    onSelect: () => find()?.onSelect(),
    children: item.children?.map((c) => delegating(c, () => find()?.children)),
  };
}

/** The top bar reads what the current page published: the identity line and a menu spec that always runs the page's latest handlers. */
export function usePublishedPhoneHeader(): { identity: string | undefined; menu: ActionMenuSpec | undefined } {
  const { identity, getMenu } = useContext(HeaderValueContext);
  const menu = getMenu();
  return useMemo(
    () => ({ identity, menu: menu ? { items: menu.items.map((i) => delegating(i, () => getMenu()?.items)) } : undefined }),
    // `menu` is the spec at the last signature change; its handlers delegate, so this memo never goes stale.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [identity, menuSignature(menu), getMenu],
  );
}
