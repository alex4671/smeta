import { Editable } from "@mantine/core";
import type { CSSProperties } from "react";

import "./inline-field.css";

const BASE_STYLES = {
  preview: { minWidth: 0, paddingInline: 4, borderRadius: 4 },
  input: { minWidth: 0, width: "100%", paddingInline: 4 },
} satisfies Partial<Record<"preview" | "input", CSSProperties>>;

const NUMBER_STYLES = {
  preview: { ...BASE_STYLES.preview, textAlign: "right" as const },
  input: { ...BASE_STYLES.input, textAlign: "right" as const },
};

type InlineFieldProps = {
  name: string;
  value: string;
  /** Accessible name of both the preview and the input. */
  label: string;
  placeholder?: string;
  /** Right-aligned numeric field with a decimal keyboard. */
  numeric?: boolean;
  /** Datalist id from the editor page, for history and unit suggestions. */
  list?: string;
  /**
   * The history datalist makes the input a combobox; the name field keeps the
   * plain textbox role because the suggestions are only a helper.
   */
  inputRole?: "textbox";
  style?: CSSProperties;
  onChange: (value: string) => void;
  onCommit: (value: string) => void;
  onRevert?: (value: string) => void;
};

/**
 * One editable value: plain text until clicked, then a real input. Mantine
 * Editable keeps a hidden input with the same name while the text is shown,
 * so the surrounding autosave form submits without special handling.
 */
export function InlineField({
  name,
  value,
  label,
  placeholder,
  numeric,
  list,
  inputRole,
  style,
  onChange,
  onCommit,
  onRevert,
}: InlineFieldProps) {
  return (
    <Editable
      name={name}
      value={value}
      activationMode="click"
      aria-label={label}
      placeholder={{ preview: placeholder ?? "—", edit: label }}
      onChange={onChange}
      onValueCommit={onCommit}
      onValueRevert={(next) => onRevert?.(next)}
      style={style}
      classNames={{ preview: "inline-field-preview" }}
      styles={numeric ? NUMBER_STYLES : BASE_STYLES}
    >
      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
      <Editable.Input
        inputMode={numeric ? "decimal" : undefined}
        list={list}
        role={inputRole}
      />
      <Editable.Preview />
    </Editable>
  );
}
