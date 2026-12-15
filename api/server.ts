import { createApi } from './http.ts'

const port = Number(process.env.DIAGRAM_API_PORT || 4711)
const server = createApi()
server.listen(port, '127.0.0.1', () => console.log(`Diagram API http://127.0.0.1:${port}/`))
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => server.close())
