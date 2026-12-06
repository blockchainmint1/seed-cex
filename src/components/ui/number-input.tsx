import { useEffect, useState, type InputHTMLAttributes } from "react";

type Props = Omit<InputHTMLAttributes<HTMLInputElement>, "value" | "onChange" | "type"> & {
  value: number;
  onValue: (n: number) => void;
};

/**
 * A number box that can be cleared: it keeps what the member typed (including an empty box)
 * and only reports a number when the text is one. Fixes the "can't backspace the 0 / 500" bug.
 */
export function NumberInput({ value, onValue, onBlur, ...rest }: Props) {
  const [text, setText] = useState(Number.isFinite(value) ? String(value) : "");
  useEffect(() => {
    // Follow outside changes (presets, resets), but never overwrite what is being typed.
    setText((t) => (t.trim() !== "" && Number(t) === value ? t : Number.isFinite(value) ? String(value) : ""));
  }, [value]);
  return (
    <input
      type="number"
      {...rest}
      value={text}
      onChange={(e) => {
        const t = e.target.value;
        setText(t);
        if (t.trim() !== "" && Number.isFinite(Number(t))) onValue(Number(t));
      }}
      onBlur={(e) => {
        if (text.trim() === "" || !Number.isFinite(Number(text))) setText(Number.isFinite(value) ? String(value) : "");
        onBlur?.(e);
      }}
    />
  );
}
