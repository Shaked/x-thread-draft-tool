import { Link } from 'react-router-dom'
import './List.css'

export function List({ children }) {
  return <ul className="ui-list">{children}</ul>
}

export function ListItem({ title, to, onOpen, linkRef, meta = [], badge, actions, actionsInline = false, children }) {
  const className = ['ui-list-item', to && 'ui-list-item--link', actionsInline && 'ui-list-item--inline'].filter(Boolean).join(' ')
  return (
    <li className={className}>
      <div className="ui-list-item__body">
        <div className="ui-list-item__head">
          <p className="ui-list-item__title" dir="auto">
            {to ? <Link ref={linkRef} to={to} onClick={onOpen} className="ui-list-item__link">{title}</Link> : title}
          </p>
          {badge}
        </div>
        {meta.length > 0 && (
          <div className="ui-list-item__meta">
            {meta.map((item, index) => (
              <span key={index}>{item}</span>
            ))}
          </div>
        )}
        {children}
      </div>
      {actions && <div className="ui-list-item__actions">{actions}</div>}
    </li>
  )
}
