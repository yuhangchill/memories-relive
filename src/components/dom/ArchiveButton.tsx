import type { ComponentPropsWithRef } from 'react'
import styles from './archiveControls.module.css'

type Props = ComponentPropsWithRef<'button'> & {
    kind?: 'secondary' | 'primary' | 'icon' | 'bare'
}

// One hit area and one set of interaction states across archive and detail.
export function ArchiveButton({ kind = 'secondary', className = '', ...props }: Props) {
    return <button type="button" data-kind={kind} className={styles.button + ' ' + className} {...props} />
}
