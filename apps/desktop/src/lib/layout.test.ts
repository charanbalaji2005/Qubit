import { describe, expect, it } from "vitest";
import { paneIds, removePane, resizeAt, splitPane, type LayoutNode } from "./layout";

const leaf = (id: string): LayoutNode => ({ type: "pane", paneId: id });

describe("layout", () => {
  it("splits and flattens same-direction splits", () => {
    let l = splitPane(leaf("a"), "a", "b", "row");
    expect(paneIds(l)).toEqual(["a", "b"]);
    l = splitPane(l, "a", "c", "row");
    expect(l.type === "split" && l.children.length).toBe(3);
    expect(paneIds(l)).toEqual(["a", "c", "b"]);
  });

  it("nests perpendicular splits", () => {
    let l = splitPane(leaf("a"), "a", "b", "row");
    l = splitPane(l, "b", "c", "col");
    expect(paneIds(l)).toEqual(["a", "b", "c"]);
    expect(l.type === "split" && l.children[1].type).toBe("split");
  });

  it("removes panes and collapses", () => {
    let l = splitPane(leaf("a"), "a", "b", "row");
    l = splitPane(l, "b", "c", "col");
    const r1 = removePane(l, "c")!;
    expect(paneIds(r1)).toEqual(["a", "b"]);
    const r2 = removePane(r1, "a")!;
    expect(r2).toEqual(leaf("b"));
    expect(removePane(r2, "b")).toBeNull();
  });

  it("renormalises sizes after removal", () => {
    let l = splitPane(leaf("a"), "a", "b", "row");
    l = splitPane(l, "b", "c", "row");
    const r = removePane(l, "a")!;
    expect(r.type === "split" && Math.round(r.sizes.reduce((x, y) => x + y, 0))).toBe(100);
  });

  it("resizes nested splits by path", () => {
    let l = splitPane(leaf("a"), "a", "b", "row");
    l = splitPane(l, "b", "c", "col");
    const r = resizeAt(l, [1], [30, 70]);
    expect(r.type === "split" && r.children[1].type === "split" && r.children[1].sizes).toEqual([30, 70]);
  });
});
