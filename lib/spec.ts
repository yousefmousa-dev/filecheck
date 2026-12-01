import { z } from "zod";
import type { VendorSpec } from "./types.ts";

export const SpecSchema = z
  .object({
    vendor: z.string(),
    keyField: z.string(),
    fields: z
      .array(
        z.object({
          name: z.string(),
          label: z.string().optional(),
          required: z.boolean(),
          type: z.enum(["string", "integer", "decimal", "date", "zip5", "state", "enum"]),
          values: z.array(z.string()).optional(),
          maxLength: z.number().optional(),
          aliases: z.array(z.string()).optional(),
          description: z.string().optional(),
        })
      )
      .min(1),
    codeMapping: z.object({ sourceField: z.string(), targetField: z.string() }).optional(),
    referenceCheck: z.object({ field: z.string(), label: z.string() }).optional(),
  })
  .superRefine((s, ctx) => {
    const names = new Set(s.fields.map((f) => f.name));
    const need = (path: (string | number)[], v: string, what: string) => {
      if (!names.has(v)) ctx.addIssue({ code: "custom", path, message: `${what} "${v}" is not one of the spec's fields` });
    };
    need(["keyField"], s.keyField, "keyField");
    if (s.codeMapping) {
      need(["codeMapping", "targetField"], s.codeMapping.targetField, "codeMapping.targetField");
    }
    if (s.referenceCheck) need(["referenceCheck", "field"], s.referenceCheck.field, "referenceCheck.field");
    const dup = s.fields.find((f, i) => s.fields.findIndex((g) => g.name === f.name) !== i);
    if (dup) ctx.addIssue({ code: "custom", path: ["fields"], message: `field name "${dup.name}" appears twice` });
  });

export function parseSpec(text: string): { spec?: VendorSpec; error?: string } {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return { error: "That file is not valid JSON." };
  }
  const r = SpecSchema.safeParse(json);
  if (!r.success) {
    const i = r.error.issues[0];
    return { error: `Spec problem at ${i.path.join(".") || "root"}: ${i.message}` };
  }
  return { spec: r.data };
}
