import { readFileSync } from "fs";
import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { isJpeg, monthIsOver, pdfSafe, reportFileName, roomFor, rupees, scopeStatus, type PhotoInfo, type ReceiptReport } from "@/lib/receipts";
import { buildReceiptsPdf, pdfOrder } from "@/lib/receipt-pdf";
import type { Expense } from "@/lib/types";

const exp = (id: string, clinic: Expense["clinic"], date: string, amount = 100, enteredAt = `${date}T05:00:00Z`): Expense => ({
  id, date, amount, category: "Lab", clinic, paidBy: "BANK", note: "", enteredBy: "s1", enteredAt,
});
const photo = (id: string, expenseId: string, uploadedAt = "2026-11-20T05:00:00Z", removedAt?: string): PhotoInfo => ({
  id, expenseId, filePath: `${expenseId}/${id}.jpg`, sizeBytes: 1000, uploadedBy: "s1", uploadedAt, removedAt,
});
const report = (over: Partial<ReceiptReport> = {}): ReceiptReport => ({
  id: "r1", month: "2026-11", scope: "SDC1", filePath: "x.pdf", sizeBytes: 1, expenseCount: 2, photoCount: 2, madeBy: "a", madeAt: "2026-12-01T05:00:00Z", ...over,
});

const expenses = [exp("e1", "SDC1", "2026-11-03"), exp("e2", "SDC1", "2026-11-10"), exp("e3", "SHARED", "2026-11-11"), exp("e4", "SDC2", "2026-11-12")];
const photos = [photo("p1", "e1"), photo("p2", "e1"), photo("p3", "e3")];

describe("receipt rules", () => {
  it("splits a month into SDC 1, SDC 2 and Shared; shared expenses never go into a clinic's PDF", () => {
    const s = scopeStatus("2026-11", expenses, photos, [], "2026-12-05");
    expect(s.map((x) => [x.scope, x.expenses.length, x.withPhotos, x.photoCount])).toEqual([
      ["SDC1", 2, 1, 2],
      ["SDC2", 1, 0, 0],
      ["SHARED", 1, 1, 1],
    ]);
  });

  it("never allows deleting photos before the month is over, before a PDF, or before it is downloaded", () => {
    expect(scopeStatus("2026-11", expenses, photos, [], "2026-11-30")[0].deleteBlock).toMatch(/not over/);
    expect(scopeStatus("2026-11", expenses, photos, [], "2026-12-05")[0].deleteBlock).toMatch(/Make the PDF/);
    expect(scopeStatus("2026-11", expenses, photos, [report()], "2026-12-05")[0].deleteBlock).toMatch(/Download/);
    expect(scopeStatus("2026-11", expenses, photos, [report({ downloadedAt: "2026-12-01T06:00:00Z" })], "2026-12-05")[0].deleteBlock).toBeUndefined();
  });

  it("asks for a new PDF when a photo or expense changed after it was made", () => {
    const dl = { downloadedAt: "2026-12-01T06:00:00Z" };
    const later = [...photos.filter((p) => p.id !== "p2"), photo("p9", "e1", "2026-12-02T05:00:00Z")];
    const a = scopeStatus("2026-11", expenses, later, [report(dl)], "2026-12-05")[0];
    expect(a.stale).toBe(true);
    expect(a.deleteBlock).toMatch(/Make the PDF again/);
    const moreExp = [...expenses, exp("e5", "SDC1", "2026-11-28", 50, "2026-12-03T05:00:00Z")];
    expect(scopeStatus("2026-11", moreExp, photos, [report(dl)], "2026-12-05")[0].stale).toBe(true);
  });

  it("treats a PDF whose photos were deleted as final", () => {
    const done = report({ downloadedAt: "x", photosDeletedAt: "2026-12-02T00:00:00Z", photosDeletedCount: 2 });
    const kept = [photo("p1", "e1", "2026-11-20T05:00:00Z", "2026-12-02T00:00:00Z"), photo("p2", "e1", "2026-11-20T05:00:00Z", "2026-12-02T00:00:00Z")];
    const s = scopeStatus("2026-11", expenses, kept, [done], "2026-12-05")[0];
    expect(s.photoCount).toBe(0);
    expect(s.stale).toBe(false);
    const late = scopeStatus("2026-11", expenses, [...kept, photo("p7", "e2", "2026-12-04T00:00:00Z")], [done], "2026-12-05")[0];
    expect(late.deleteBlock).toMatch(/final/);
  });

  it("counts room for photos without the ones already in a PDF", () => {
    expect(roomFor(undefined)).toBe(3);
    expect(roomFor([photo("a", "e"), photo("b", "e")])).toBe(1);
    expect(roomFor([photo("a", "e", "t", "gone"), photo("b", "e")])).toBe(2);
  });

  it("small helpers", () => {
    expect(isJpeg(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe(true);
    expect(isJpeg(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false);
    expect(monthIsOver("2026-11", "2026-11-30")).toBe(false);
    expect(monthIsOver("2026-11", "2026-12-01")).toBe(true);
    expect(pdfSafe("₹500 · பூ")).toBe("Rs 500 - ?");
    expect(rupees(123456)).toBe("Rs 1,23,456");
    expect(reportFileName("2026-11", "SHARED")).toBe("SDC-receipts-2026-11-Shared.pdf");
  });
});

describe("receipts PDF", () => {
  it("lists every expense, then one page per photo, in date order", async () => {
    // A tiny real JPEG (1x1) made by PIL.
    const jpg = new Uint8Array(Buffer.from(
      "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/wAALCAABAAEBAREA/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/9oACAEBAAA/ACv/2Q==",
      "base64",
    ));
    const list = [exp("b", "SDC1", "2026-11-10", 250), exp("a", "SDC1", "2026-11-02", 6100)];
    list[1].note = "Crown — Tamil note பூ";
    const { bytes, photoCount } = await buildReceiptsPdf({
      month: "2026-11", scope: "SDC1", expenses: list,
      photos: new Map([["a", [jpg, jpg]], ["b", [jpg]]]),
      payeeNames: {}, madeBy: "Doctor", madeAt: new Date("2026-12-01T05:00:00Z"),
    });
    expect(photoCount).toBe(3);
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBe(4);
    expect(pdfOrder(list).map((e) => e.id)).toEqual(["a", "b"]);
  });
});
