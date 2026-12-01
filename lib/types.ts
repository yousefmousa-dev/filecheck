export type FieldType = "string" | "integer" | "decimal" | "date" | "zip5" | "state" | "enum";

export interface SpecField {
  name: string;
  label?: string;
  required: boolean;
  type: FieldType;
  values?: string[];
  maxLength?: number;
  aliases?: string[];
  description?: string;
}

export interface VendorSpec {
  vendor: string;
  keyField: string;
  fields: SpecField[];
  /** The target field's value is the vendor value looked up from the mapped source column's code. */
  codeMapping?: { sourceField: string; targetField: string };
  referenceCheck?: { field: string; label: string };
}

/** target (spec) field name -> source column name, or null when unmapped */
export type Mapping = Record<string, string | null>;

export type Confidence = "high" | "medium" | "low";

export interface Suggestion {
  target: string;
  source: string | null;
  confidence: Confidence;
  reason: string;
}
