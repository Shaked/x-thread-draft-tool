import './SignupChart.css'

const utc = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' })

export default function SignupChart({ days }) {
  if (!days.length) return null
  const range = utc.formatRange(new Date(days[0].day), new Date(days.at(-1).day))
  const maximum = Math.max(1, ...days.map(({ signups }) => signups))
  return (
    <figure className="ui-signup-chart">
      <figcaption>
        <strong>Signups by day</strong>
        <span dir="ltr">{range} UTC</span>
      </figcaption>
      <div className="ui-signup-chart__bars" dir="ltr">
        {days.map(({ day, signups }) => {
          const height = (signups / maximum) * 100
          return (
            <div key={day}>
              <strong>{signups}</strong>
              <svg viewBox="0 0 1 100" preserveAspectRatio="none" aria-hidden="true">
                <rect y={100 - height} width="1" height={height} />
              </svg>
              <time dateTime={day} aria-label={day}>{day.slice(-2)}</time>
            </div>
          )
        })}
      </div>
    </figure>
  )
}
