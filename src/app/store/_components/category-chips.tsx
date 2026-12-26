import Link from 'next/link';

export function CategoryChips({ cats, active }: { cats: [string, string][]; active: string }) {
  return (
    <nav className="flex gap-2 overflow-x-auto pb-3 pt-1 [scrollbar-width:none]">
      {cats.map(([k, v]) => (
        <Link key={k} href={k === 'all' ? '/store' : `/store?c=${k}`} scroll={false}
          className={`flex-none rounded-full border px-3.5 py-1.5 text-sm font-bold ${k === active ? 'border-[#0E7C66] bg-[#0E7C66] text-white' : 'border-[#E5E1D8] bg-white'}`}>
          {v}
        </Link>
      ))}
    </nav>
  );
}
