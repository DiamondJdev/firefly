type SectionProps = { id: string; title: string; note?: string; action?: React.ReactNode; children: React.ReactNode };

export const Section = ({ id, title, note, action, children }: SectionProps) => (
  <section aria-labelledby={id} className="mt-12">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
      <div>
        <h2 id={id} className="text-lg font-medium tracking-tight">
          {title}
        </h2>
        {note ? <p className="mt-0.5 text-sm text-muted-foreground">{note}</p> : null}
      </div>
      {action}
    </div>
    {children}
  </section>
);
