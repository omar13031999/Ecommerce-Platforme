import Link from 'next/link';
import styles from '../storefront.module.css';

export function CategoryChips({ cats, active }: { cats: [string, string][]; active: string }) {
  return (
    <nav className={styles.chips} aria-label="أقسام المتجر">
      {cats.map(([k, v]) => (
        <Link key={k} href={k === 'all' ? '/store' : `/store?c=${k}`} scroll={false}
          aria-current={k === active ? 'page' : undefined}
          className={`${styles.chip} ${k === active ? styles.activeChip : ''}`}>
          {v}
        </Link>
      ))}
    </nav>
  );
}
