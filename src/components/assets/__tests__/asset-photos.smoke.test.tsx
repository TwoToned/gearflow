// @vitest-environment jsdom
import React from "react";
import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";

const h = vi.hoisted(() => ({ setPrimary: vi.fn(async () => ({ id: "x" })), remove: vi.fn(async () => ({ id: "x" })), add: vi.fn(async () => ({ id: "x" })) }));
vi.mock("@/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/hooks/use-media-writes", () => ({ useMediaWrites: () => h }));
vi.mock("@/components/ui/app-image", () => ({ AppImage: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));
vi.mock("@/components/media/media-lightbox", () => ({ MediaLightbox: () => null, useLightbox: () => ({ lightboxState: { open: false, images: [], index: 0 }, openLightbox: vi.fn(), closeLightbox: vi.fn() }) }));

import { AssetPhotos } from "@/components/assets/detail/asset-photos";

const photo = (id: string, isPrimary = false) => ({ id, fileId: `f${id}`, type: "PHOTO", isPrimary, sortOrder: 0, file: { id: `f${id}`, fileName: `${id}.jpg`, fileSize: 10, mimeType: "image/jpeg", url: `/api/files/${id}` } });

describe("AssetPhotos (A6)", () => {
  it("ticking one photo offers Set as photo, Download 1 and Remove 1; two photos drop Set as photo", () => {
    render(<AssetPhotos assetId="a1" canEdit photos={[photo("p1"), photo("p2"), photo("p3", true)]} />);
    expect(screen.getByText("Upload")).toBeTruthy();
    expect(screen.getByText("or drop files here")).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select p1.jpg" }));
    expect(screen.getByRole("button", { name: "Set as photo" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Download 1" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Remove 1" })).toBeTruthy();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select p2.jpg" }));
    expect(screen.queryByRole("button", { name: "Set as photo" })).toBeNull();
    expect(screen.getByRole("button", { name: "Remove 2" })).toBeTruthy();
  });

  it("Set as photo writes the existing setPrimary for that unit and photo", async () => {
    render(<AssetPhotos assetId="a1" canEdit photos={[photo("p1"), photo("p2")]} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Select p2.jpg" }));
    fireEvent.click(screen.getByRole("button", { name: "Set as photo" }));
    expect(h.setPrimary).toHaveBeenCalledWith("a1", "p2");
  });

  it("a viewer sees the grid but no Upload and no write verbs", () => {
    render(<AssetPhotos assetId="a1" canEdit={false} photos={[photo("p1")]} />);
    expect(screen.queryByText("Upload")).toBeNull();
    fireEvent.click(screen.getByRole("checkbox", { name: "Select p1.jpg" }));
    expect(screen.getByRole("button", { name: "Download 1" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Remove/ })).toBeNull();
    expect(screen.queryByRole("button", { name: "Set as photo" })).toBeNull();
  });

  it("no photos says so", () => {
    render(<AssetPhotos assetId="a1" canEdit photos={[]} />);
    expect(screen.getByText("No photos on this unit yet.")).toBeTruthy();
  });
});
