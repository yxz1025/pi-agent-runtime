export interface JsonSchemaLike {
  type?: string | string[];
  required?: string[];
  properties?: Record<string, JsonSchemaLike>;
  items?: JsonSchemaLike;
  enum?: unknown[];
  additionalProperties?: boolean | JsonSchemaLike;
}

export interface OutputValidationResult {
  ok: boolean;
  data?: unknown;
  errors: string[];
}

export function extractJsonFromText(text: string): {
  parsed?: unknown;
  error?: string;
} {
  const trimmed = text.trim();
  if (!trimmed) return { error: "Output text is empty." };

  // Prefer fenced ```json ... ``` block if present
  const fenced = trimmed.match(/```(?:json)?\s*\n([\s\S]*?)\n```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;

  try {
    return { parsed: JSON.parse(candidate) };
  } catch {
    // Fallback: try slicing from first { or [ to last } or ]
    const objStart = candidate.indexOf("{");
    const arrStart = candidate.indexOf("[");
    const start =
      objStart === -1
        ? arrStart
        : arrStart === -1
        ? objStart
        : Math.min(objStart, arrStart);
    const end = Math.max(candidate.lastIndexOf("}"), candidate.lastIndexOf("]"));
    if (start >= 0 && end > start) {
      try {
        return { parsed: JSON.parse(candidate.slice(start, end + 1)) };
      } catch (err) {
        return {
          error: `Failed to parse extracted JSON: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    }
    return { error: "Output does not contain valid JSON." };
  }
}

function matchesType(value: unknown, expected: string): boolean {
  if (expected === "null") return value === null;
  if (expected === "array") return Array.isArray(value);
  if (expected === "object") {
    return typeof value === "object" && value !== null && !Array.isArray(value);
  }
  if (expected === "integer") {
    return typeof value === "number" && Number.isInteger(value);
  }
  return typeof value === expected;
}

function validateNode(
  value: unknown,
  schema: JsonSchemaLike,
  path: string,
  errors: string[],
): void {
  if (schema.enum && !schema.enum.some((item) => Object.is(item, value))) {
    errors.push(`${path}: value must be one of ${JSON.stringify(schema.enum)}`);
    return;
  }

  if (schema.type) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!types.some((t) => matchesType(value, t))) {
      errors.push(`${path}: expected type ${types.join("|")}`);
      return;
    }
  }

  if (
    schema.properties &&
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  ) {
    const obj = value as Record<string, unknown>;
    for (const reqKey of schema.required ?? []) {
      if (!(reqKey in obj) || obj[reqKey] === undefined) {
        errors.push(`${path}.${reqKey}: missing required property`);
      }
    }
    for (const [key, propSchema] of Object.entries(schema.properties)) {
      if (key in obj && obj[key] !== undefined) {
        validateNode(obj[key], propSchema, `${path}.${key}`, errors);
      }
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) {
        if (!(key in schema.properties)) {
          errors.push(`${path}.${key}: additional property not allowed`);
        }
      }
    }
  }

  if (schema.items && Array.isArray(value)) {
    value.forEach((item, index) => {
      validateNode(item, schema.items!, `${path}[${index}]`, errors);
    });
  }
}

export function validateStructuredOutput(
  rawText: string,
  schema: JsonSchemaLike,
): OutputValidationResult {
  const extracted = extractJsonFromText(rawText);
  if (extracted.error) {
    return { ok: false, errors: [extracted.error] };
  }
  const errors: string[] = [];
  validateNode(extracted.parsed, schema, "$", errors);
  return {
    ok: errors.length === 0,
    data: extracted.parsed,
    errors,
  };
}
