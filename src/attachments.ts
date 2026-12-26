import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { FILES_DIR, MAX_UPLOAD_BYTES } from "./config.ts";
import { addEvent, InputError } from "./cases.ts";
import { exec, row, rows, tx } from "./db.ts";
import { fmtBytes } from "./time.ts";

export interface Attachment {
  id: number;
  case_id: number;
  filename: string;
  content_type: string;
  size_bytes: number;
  storage_key: string;
  created_at: Date;
}

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export const isImage = (a: Pick<Attachment, "content_type">) => IMAGE_TYPES.has(a.content_type);

const INLINE_TYPES = new Set([...IMAGE_TYPES, "application/pdf", "text/plain"]);
export const servesInline = (a: Pick<Attachment, "content_type">) => INLINE_TYPES.has(a.content_type);

function sniff(buf: Buffer, declared: string): string {
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "image/jpeg";
  if (buf.subarray(0, 6).toString("latin1") === "GIF87a" || buf.subarray(0, 6).toString("latin1") === "GIF89a") return "image/gif";
  if (buf.subarray(0, 4).toString("latin1") === "RIFF" && buf.subarray(8, 12).toString("latin1") === "WEBP") return "image/webp";
  if (buf.subarray(0, 5).toString("latin1") === "%PDF-") return "application/pdf";
  if (buf.subarray(4, 8).toString("latin1") === "ftyp" && /^(heic|heix|mif1|msf1)$/.test(buf.subarray(8, 12).toString("latin1"))) {
    return "image/heic";
  }
  if (declared === "text/plain" || declared === "text/csv" || declared === "application/json") {
    return buf.includes(0) ? "application/octet-stream" : "text/plain";
  }
  return "application/octet-stream";
}

export function cleanFilename(name: string): string {
  const base = path.basename(name.replace(/\\/g, "/")).replace(/[\u0000-\u001f\u007f"]/g, "").trim();
  return (base || "file").slice(0, 120);
}

export async function saveAttachment(caseId: number, file: File): Promise<Attachment> {
  if (!file.size) throw new InputError("file", "Choose a file to upload");
  if (file.size > MAX_UPLOAD_BYTES) throw new InputError("file", `The file must be smaller than ${fmtBytes(MAX_UPLOAD_BYTES)}`);
  const buf = Buffer.from(await file.arrayBuffer());
  const contentType = sniff(buf, file.type);
  const filename = cleanFilename(file.name);
  const key = `${new Date().getFullYear()}/${crypto.randomUUID()}`;
  const dest = path.join(FILES_DIR, key);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf, { mode: 0o600, flag: "wx" });
  try {
    return await tx(async (c) => {
      const a = await row<Attachment>(
        `INSERT INTO attachments (case_id, filename, content_type, size_bytes, storage_key) VALUES ($1, $2, $3, $4, $5)
         RETURNING id, case_id, filename, content_type, size_bytes, storage_key, created_at`,
        [caseId, filename, contentType, buf.length, key],
        c,
      );
      await addEvent(c, caseId, "attachment", `Enclosure added: ${filename}.`);
      return a!;
    });
  } catch (e) {
    fs.rmSync(dest, { force: true });
    throw e;
  }
}

export const listAttachments = (caseId: number) =>
  rows<Attachment>(
    "SELECT id, case_id, filename, content_type, size_bytes, storage_key, created_at FROM attachments WHERE case_id = $1 ORDER BY created_at, id",
    [caseId],
  );

export const getAttachment = (caseId: number, id: number) =>
  row<Attachment>(
    "SELECT id, case_id, filename, content_type, size_bytes, storage_key, created_at FROM attachments WHERE case_id = $1 AND id = $2",
    [caseId, id],
  );

export const attachmentPath = (a: Pick<Attachment, "storage_key">) => path.join(FILES_DIR, a.storage_key);

export async function removeAttachment(caseId: number, id: number): Promise<boolean> {
  const a = await getAttachment(caseId, id);
  if (!a) return false;
  await tx(async (c) => {
    await exec("DELETE FROM attachments WHERE id = $1", [id], c);
    await addEvent(c, caseId, "attachment", `Enclosure removed: ${a.filename}.`);
  });
  fs.rmSync(attachmentPath(a), { force: true });
  return true;
}
