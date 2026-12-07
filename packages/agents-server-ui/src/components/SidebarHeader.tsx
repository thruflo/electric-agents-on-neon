import neonFactoryIcon from '../assets/neon-factory.svg'
import styles from './SidebarHeader.module.css'

/**
 * Sidebar header row. The sidebar/search controls are fixed at the shell
 * level (left) so they stay stationary while the sidebar animates under them.
 * This row preserves the top gutter and macOS draggable titlebar surface, and
 * carries the "Neon Agents" brand on the right.
 */
export function SidebarHeader(): React.ReactElement {
  return (
    <div className={styles.header}>
      <span className={styles.brand}>
        <img
          className={styles.brandIcon}
          src={neonFactoryIcon}
          alt=""
          aria-hidden="true"
        />
        Neon Agents
      </span>
    </div>
  )
}
