import { useCallback, useEffect, useRef } from 'react'
import { DndContext, closestCenter, PointerSensor, TouchSensor, useSensor, useSensors } from '@dnd-kit/core'
import { arrayMove, SortableContext, verticalListSortingStrategy, useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import Button from '../ui/Button'
import IconButton from '../ui/IconButton'
import { useViewAsReason } from '../utils/viewAs'
import PostBox from './PostBox'
import ThreadOutline from './ThreadOutline'
import PostKeyboardSensor from './postKeyboardSensor'
import usePostFocus from './usePostFocus'
import './ThreadComposer.css'

function SortablePost({ post, index, totalPosts, onUpdate, onRemove, onFocus, readOnly, locked, updated }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } = useSortable({
    id: post.id, disabled: locked
  })

  const setRef = useCallback((node) => {
    setNodeRef(node)
    if (node) {
      node.style.setProperty('--drag-transform', CSS.Transform.toString(transform) ?? 'none')
      node.style.setProperty('--drag-transition', transition ?? 'none')
    }
  }, [setNodeRef, transform, transition])

  return (
    <div ref={setRef} data-thread-post={post.id} className={`thread-post${isDragging ? ' thread-post--dragging' : ''}${updated ? ' thread-post--updated' : ''}`}>
      <PostBox
        post={post}
        index={index}
        totalPosts={totalPosts}
        onChange={onUpdate}
        onRemove={onRemove}
        onFocusPost={onFocus}
        readOnly={readOnly}
        dragHandleProps={!locked ? { ...attributes, ...listeners, ref: setActivatorNodeRef } : undefined}
      />
    </div>
  )
}

function ThreadHeading({ posts, view }) {
  if (!view.single) {
    return (
      <div className="thread-composer__header">
        <h2 className="thread-composer__title">Compose thread</h2>
      </div>
    )
  }
  return (
    <div className="thread-focus">
      <Button variant="ghost" size="sm" ariaLabel="Return to draft" icon="back" mirror onClick={view.back}>Draft</Button>
      <h2 aria-live="polite"><bdi>Post {view.index + 1} of {posts.length}</bdi></h2>
      <div className="thread-focus__steps">
        <IconButton icon="prev" mirror label="Previous post" disabled={view.index === 0} onClick={() => view.open(posts[view.index - 1].id)} />
        <IconButton icon="next" mirror label="Next post" disabled={view.index + 1 === posts.length} onClick={() => view.open(posts[view.index + 1].id)} />
      </div>
    </div>
  )
}

function usePostSorting(ids, onMove) {
  const destination = useRef(null)
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
    useSensor(PostKeyboardSensor, { ids, destination })
  )

  useEffect(() => () => destination.current?.controller.abort(), [])
  const clear = () => {
    destination.current = null
  }

  const collisionDetection = (args) => destination.current ? [{ id: destination.current.id }] : closestCenter(args)
  const onDragEnd = ({ active, over }) => {
    const from = ids.indexOf(active.id)
    const to = ids.indexOf(destination.current?.id ?? over?.id)
    clear()
    if (from >= 0 && to >= 0 && from !== to) onMove(from, to)
  }

  return { sensors, collisionDetection, onDragEnd, onDragCancel: clear }
}

export default function ThreadComposer({ posts, onPostsChange, readOnly = false, highlightIds = [] }) {
  const reason = useViewAsReason()
  const locked = readOnly || Boolean(reason)
  const root = useRef(null)
  const view = usePostFocus(root, posts, locked)
  const ids = posts.map((post) => post.id)
  const sorting = usePostSorting(ids, (from, to) => onPostsChange(arrayMove(posts, from, to)))

  const insert = (index) => {
    const post = { id: crypto.randomUUID(), text: '', images: [], embeddedTweet: null }
    const copy = [...posts]
    copy.splice(index, 0, post)
    if (view.single) view.open(post.id, true)
    onPostsChange(copy)
  }

  const remove = (index) => {
    if (posts.length <= 1) return
    if (view.single) view.open((posts[index + 1] ?? posts[index - 1]).id)
    onPostsChange(posts.filter((_, i) => i !== index))
  }

  const update = (index, post) => {
    const copy = [...posts]
    copy[index] = post
    onPostsChange(copy)
  }

  return (
    <div ref={root} className="thread-composer" {...view.events}>
      <div className="thread-layout">
        <div className="thread-main">
          {!readOnly && <ThreadHeading posts={posts} view={view} />}
          <DndContext {...sorting}>
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              <div className="posts-list">
                {posts.map((post, index) => (
                  <div key={post.id} hidden={view.single && index !== view.index}>
                    {!readOnly && !view.single && (
                      <div className="thread-insert">
                        <Button variant="ghost" icon="plus" fullWidth onClick={() => insert(index)} disabledReason={reason}>
                          Insert post here
                        </Button>
                      </div>
                    )}
                    <SortablePost
                      post={post}
                      index={index}
                      totalPosts={posts.length}
                      onUpdate={(updated) => update(index, updated)}
                      onRemove={() => remove(index)}
                      onFocus={locked || view.single ? undefined : () => view.open(post.id)}
                      readOnly={readOnly}
                      locked={locked || view.single}
                      updated={highlightIds.includes(post.id)}
                    />
                  </div>
                ))}
              </div>
            </SortableContext>
          </DndContext>
          {!readOnly && (
            <div className="thread-add">
              <Button variant="secondary" icon="plus" fullWidth onClick={() => insert(posts.length)} disabledReason={reason}>
                Add post
              </Button>
            </div>
          )}
        </div>
        {!locked && <ThreadOutline posts={posts} view={view} />}
      </div>
    </div>
  )
}
