import './Logo.css'

// The app logo: a needle and thread on a violet tile. Same artwork as public/logo.svg.
// Decorative (aria-hidden): the app name always sits next to it. `size` md is 24 px, lg is 48 px.
export default function Logo({ size = 'md' }) {
  return (
    <svg className={`ui-logo ui-logo--${size}`} viewBox="0 0 1024 1024" aria-hidden="true" focusable="false">
      <rect width="1024" height="1024" rx="230" fill="#6D28D9" />
      <g fill="#fff">
        <polygon points="230,794 681,425 599,343" />
        <circle cx="640" cy="384" r="58" />
      </g>
      <circle cx="643" cy="381" r="24" fill="#6D28D9" />
      <path
        d="M668.7 338.9C760 230 890 340 800 520C730 690 520 640 600 800C640 880 760 860 830 800"
        fill="none"
        stroke="#fff"
        strokeWidth="64"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}
