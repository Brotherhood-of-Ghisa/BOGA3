import type { ReactNode } from 'react';

export function Button({ children, id, onPress, pressed, disabled }: {
  children: ReactNode; id: string; onPress: () => void; pressed?: boolean; disabled?: boolean;
}) {
  return (
    <button aria-pressed={pressed} data-testid={id} disabled={disabled} onClick={onPress} type="button">
      {children}
    </button>
  );
}

/** One choice of a few, as a row of buttons. */
export function Choice<T extends string | number>({ label, id, options, value, onChange }: {
  label: string; id: string; options: readonly { value: T; label: string }[]; value: T; onChange: (value: T) => void;
}) {
  return (
    <Row title={label}>
      {options.map((option) => (
        <Button id={`${id}-${option.value}`} key={option.value} onPress={() => onChange(option.value)} pressed={option.value === value}>
          {option.label}
        </Button>
      ))}
    </Row>
  );
}

export function Row({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h2>{title}</h2>
      <div className="row">{children}</div>
    </section>
  );
}
