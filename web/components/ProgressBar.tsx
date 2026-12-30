import type { ReactNode } from 'react'

type Scale = { label: string; value?: number; max?: number; compact?: boolean }

function Track({label, value, max = 100, compact, usage = false}: Scale & {usage?:boolean}) {
  const ready = typeof value === 'number' && Number.isFinite(value) && Number.isFinite(max) && max > 0
  const ratio = ready ? Math.min(1, Math.max(0, value / max)) : 0
  return (
    <span className="lm-track" role={usage && ready ? 'meter' : 'progressbar'}
      aria-label={label} aria-valuemin={0} aria-valuemax={ready ? max : undefined}
      aria-valuenow={ready ? Math.min(max, Math.max(0, value)) : undefined}
      data-tone={usage && ratio >= .85 ? 'danger' : usage && ratio >= .7 ? 'warning' : undefined}
      data-compact={compact || undefined} data-pending={!ready || undefined}>
      <span style={{transform: 'scaleX(' + (ready ? ratio : .28) + ')'}} />
    </span>
  )
}

export function ProgressBar(props: Scale) {
  return <Track {...props} />
}

export function UsageMeter(props: Scale) {
  return <Track {...props} usage />
}

export function TimelineBar({start, duration, span}: {start:number;duration:number;span:number}) {
  const left = Math.max(0, Math.min(1, start / span))
  const length = Math.max(0, Math.min(1 - left, duration / span))
  return <span className="lm-track" data-compact aria-hidden="true">
    <span style={{transform: 'translateX(' + left * 100 + '%) scaleX(' + length + ')'}}/>
  </span>
}

export type SystemUsage = {cpu?:number; total:number; available:number; swap?:number;swapTotal?:number}
const gib = (bytes:number) => (bytes / 1073741824).toFixed(1)

export function SystemUsageBar({system, label}:{system:SystemUsage;label:string}) {
  const used = Math.max(0,system.total - system.available)
  function metric(name:string, text:ReactNode, value?: number, max?:number) {
    return <div className="lm-metric" dir="ltr">
      <dt>{name}</dt>
      <dd>{text}</dd>
      {value != null && max != null && max > 0 && <dd><UsageMeter label={name} value={value} max={max} compact /></dd>}
    </div>
  }
  return <dl aria-label={label} className="lm-resources">
    {metric('CPU',system.cpu == null ? '—' : system.cpu + '%',system.cpu,100)}
    {metric('RAM',system.total > 0 ? gib(used)+' / '+gib(system.total)+' GiB' : '—',used,system.total)}
    {system.swap != null && metric('Swap',gib(system.swap)+(system.swapTotal ? ' / '+gib(system.swapTotal):'')+' GiB',system.swap,system.swapTotal)}
  </dl>
}
