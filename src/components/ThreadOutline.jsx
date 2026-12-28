import Button from '../ui/Button'

export default function ThreadOutline({ posts, view }) {
  const title = view.single ? 'In this thread' : 'Thread'
  return (
    <nav className="thread-outline" aria-label="Post outline">
      <div className="thread-outline__title">
        <h3>{title}</h3>
        <bdi>{posts.length} {posts.length === 1 ? 'post' : 'posts'}</bdi>
      </div>
      <div className="thread-outline__items">
        {posts.map((post, index) => (
          <Button
            key={post.id}
            variant="ghost"
            fullWidth
            ariaLabel={`${view.single ? 'Focus' : 'Go to'} post ${index + 1}`}
            ariaCurrent={view.active === post.id ? 'step' : undefined}
            onClick={() => view.go(post.id)}
          >
            <bdi>{index + 1}</bdi>
            <bdi dir="auto">{post.text?.trim() || 'New post'}</bdi>
          </Button>
        ))}
      </div>
    </nav>
  )
}
