import { route } from '../server/router.js'

// Vercel answers 405 itself for a method that is not exported here.
export { route as GET, route as POST, route as PUT, route as PATCH, route as DELETE }
