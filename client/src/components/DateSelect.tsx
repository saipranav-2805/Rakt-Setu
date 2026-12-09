import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function daysIn(year: number, month: number): number {
  return new Date(year || 2000, month, 0).getDate();
}

interface DateSelectProps {
  id: string;
  value: string; // YYYY-MM-DD or ''
  onChange: (value: string) => void;
  fromYear: number;
  toYear: number;
  /** Spoken label for the group and each part, e.g. "Date of birth". Years are listed newest first. */
  label: string;
}

/**
 * Day, month and year as three plain selects. Works the same on every browser and phone, is quick
 * for a birthday decades back, and only reports a value once all three parts are chosen.
 */
export default function DateSelect({ id, value, onChange, fromYear, toYear, label }: DateSelectProps) {
  const [y0, m0, d0] = value ? value.split('-').map((n) => parseInt(n, 10)) : [0, 0, 0];
  const [year, setYear] = useState(y0 || 0);
  const [month, setMonth] = useState(m0 || 0);
  const [day, setDay] = useState(d0 || 0);

  useEffect(() => {
    if (!value) return;
    const [y, m, d] = value.split('-').map((n) => parseInt(n, 10));
    setYear(y);
    setMonth(m);
    setDay(d);
  }, [value]);

  const emit = (y: number, m: number, d: number) => {
    const maxDay = m ? daysIn(y, m) : 31;
    const safeDay = d > maxDay ? maxDay : d;
    if (safeDay !== d) setDay(safeDay);
    onChange(y && m && safeDay ? `${y}-${String(m).padStart(2, '0')}-${String(safeDay).padStart(2, '0')}` : '');
  };

  const years: number[] = [];
  for (let y = toYear; y >= fromYear; y--) years.push(y);
  const dayCount = month ? daysIn(year, month) : 31;

  const select = 'field appearance-none !pr-8 cursor-pointer';
  const wrap = 'relative';
  const chevron = <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-4 w-4 text-[#A68A8F]" aria-hidden="true" />;

  return (
    <div role="group" aria-labelledby={`${id}-label`} className="grid grid-cols-[0.8fr_1fr_1.2fr] gap-2">
      <span id={`${id}-label`} className="sr-only">{label}</span>
      <div className={wrap}>
        <select
          id={id}
          aria-label={`${label}: day`}
          value={day || ''}
          onChange={(e) => {
            const d = parseInt(e.target.value, 10) || 0;
            setDay(d);
            emit(year, month, d);
          }}
          className={select}
        >
          <option value="">Day</option>
          {Array.from({ length: dayCount }, (_, i) => i + 1).map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        {chevron}
      </div>
      <div className={wrap}>
        <select
          aria-label={`${label}: month`}
          value={month || ''}
          onChange={(e) => {
            const m = parseInt(e.target.value, 10) || 0;
            setMonth(m);
            emit(year, m, day);
          }}
          className={select}
        >
          <option value="">Month</option>
          {MONTHS.map((name, i) => (
            <option key={name} value={i + 1}>{name}</option>
          ))}
        </select>
        {chevron}
      </div>
      <div className={wrap}>
        <select
          aria-label={`${label}: year`}
          value={year || ''}
          onChange={(e) => {
            const y = parseInt(e.target.value, 10) || 0;
            setYear(y);
            emit(y, month, day);
          }}
          className={select}
        >
          <option value="">Year</option>
          {years.map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
        {chevron}
      </div>
    </div>
  );
}
