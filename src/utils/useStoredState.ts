import { useEffect, useState } from 'react';

const PREFIX = 'sql_trainer_ui:';

/** State for layout preferences that survives reloads. */
type Widened<T> = T extends boolean ? boolean : T extends number ? number : string;

export function useStoredState<V extends string | number | boolean>(
  key: string,
  initial: V
): [Widened<V>, React.Dispatch<React.SetStateAction<Widened<V>>>] {
  type T = Widened<V>;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = localStorage.getItem(PREFIX + key);
      if (raw === null) return initial as unknown as T;
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === typeof initial ? (parsed as T) : (initial as unknown as T);
    } catch {
      return initial as unknown as T;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(PREFIX + key, JSON.stringify(value));
    } catch {
      // Preferences are optional
    }
  }, [key, value]);

  return [value, setValue];
}
