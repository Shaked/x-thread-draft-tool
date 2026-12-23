import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Button from './Button'
import Icon from './Icon'
import IconButton from './IconButton'
import { useDismissToast } from './Toast'
import { useDismiss } from '../utils/useDismiss'
import './Menu.css'

const ITEM = '[role="menuitem"]:not(:disabled)'

// Puts a popover on the side of its button where it fits (under it when both do), and never lets it leave the screen.
// The phone bar's height is the page's scroll-padding (src/App.css). A sheet has its place from the CSS.
function placePanel(panel, button) {
  const { position, paddingTop } = getComputedStyle(panel)
  if (position === 'fixed') return
  const { top, bottom } = button.getBoundingClientRect()
  const root = document.documentElement
  const bar = parseFloat(getComputedStyle(root).scrollPaddingBottom) || 0
  const gap = parseFloat(paddingTop) || 0 // the same --space-2 as the gap to the button
  const under = root.clientHeight - bar - bottom - gap * 2
  const over = top - gap * 2
  const above = panel.offsetHeight > under && over > under
  panel.classList.toggle('ui-menu__panel--above', above)
  panel.style.maxBlockSize = `${Math.max(above ? over : under, 0)}px`
}

// A button that opens a list of actions. From 768 px the list is a popover next to the button; below it, a sheet above the
// phone bar, or the same popover with `anchored`. An item with `keepOpen` leaves the list open, unless its onSelect answers false. Arrow keys, Home and End move between items; Escape and Tab close it; Escape gives focus back to the button.
export default function Menu({ trigger, items, title, anchored = false }) {
  const [open, setOpen] = useState(false)
  const container = useRef(null)
  const panel = useRef(null)
  const dismissToast = useDismissToast()
  const listId = useId()
  const titleId = useId()

  // Closes on Escape and on a press outside the menu.
  useDismiss(open, container, setOpen)

  useLayoutEffect(() => {
    if (open) placePanel(panel.current, container.current)
  }, [open])

  // Opening moves focus to the first item, so the keyboard can use the list straight away. The page does not scroll for it.
  useEffect(() => {
    if (open) container.current?.querySelector(ITEM)?.focus({ preventScroll: true })
  }, [open])

  const toggle = () => {
    if (!open) dismissToast()
    setOpen(!open)
  }

  const close = (returnFocus) => {
    setOpen(false)
    if (returnFocus) container.current?.querySelector('[aria-haspopup="menu"]')?.focus()
  }

  // onSelect runs before any await: Safari refuses a clipboard write that starts later.
  const choose = async (item) => {
    if (!item.keepOpen) close(false)
    if ((await item.onSelect()) === false) close(false)
  }

  // Tab is not prevented: the browser moves focus, and the menu closes when focus moves to something else (onBlur below).
  // Focus that goes nowhere does not close it: Safari does that on a press of the menu's own button, and on a switch to another app.
  const onFocusOut = (event) => {
    if (open && event.relatedTarget && !container.current.contains(event.relatedTarget)) setOpen(false)
  }

  const onKeyDown = (event) => {
    const list = [...event.currentTarget.querySelectorAll(ITEM)]
    const index = list.indexOf(document.activeElement)
    if (event.key === 'Tab') return
    if (event.key === 'Escape') close(true)
    else if (event.key === 'ArrowDown') list[(index + 1) % list.length]?.focus()
    else if (event.key === 'ArrowUp') list[(index - 1 + list.length) % list.length]?.focus()
    else if (event.key === 'Home') list[0]?.focus()
    else if (event.key === 'End') list[list.length - 1]?.focus()
    else return
    event.preventDefault()
  }

  return (
    <div className="ui-menu" ref={container} onBlur={onFocusOut}>
      {trigger.iconOnly ? (
        <IconButton
          icon={trigger.icon}
          label={trigger.label}
          variant={trigger.variant === 'secondary' ? 'secondary' : 'ghost'}
          disabled={trigger.disabled}
          disabledReason={trigger.disabledReason}
          loading={trigger.loading}
          haspopup="menu"
          expanded={open}
          controls={listId}
          onClick={toggle}
        />
      ) : (
        <Button
          variant={trigger.variant}
          icon={trigger.icon}
          disabled={trigger.disabled}
          disabledReason={trigger.disabledReason}
          loading={trigger.loading}
          title={trigger.title}
          ariaLabel={trigger.label}
          haspopup="menu"
          expanded={open}
          controls={listId}
          onClick={toggle}
        >
          {trigger.label}
        </Button>
      )}
      {open && (
        <div ref={panel} className={`ui-menu__panel${anchored ? ' ui-menu__panel--anchored' : ''}`}>
          {title && (
            <p id={titleId} className="ui-menu__title">
              {title}
            </p>
          )}
          <div
            id={listId}
            className="ui-menu__list"
            role="menu"
            aria-labelledby={title ? titleId : undefined}
            aria-label={title ? undefined : trigger.label}
            onKeyDown={onKeyDown}
          >
            {items.map((item, index) => (
              <button
                key={index}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className={`ui-menu__item${item.tone === 'danger' ? ' ui-menu__item--danger' : ''}`}
                disabled={item.disabled}
                onClick={() => choose(item)}
              >
                <span className="ui-menu__label">
                  {item.label}
                  {item.icon && <Icon name={item.icon} />}
                </span>
                {item.description && <span className="ui-menu__description">{item.description}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
