import assert from 'node:assert/strict'
import { insertFlowStep, removeFlowStep } from '../src/utils/flowSteps.ts'
import type { FlowState } from '../src/utils/flowSteps.ts'

const state: FlowState = {
  nodes: [
    { id: 'start', label: '开始', nodeType: 'start' },
    { id: 'check', label: '检查', nodeType: 'decision' },
    { id: 'home', label: '首页', nodeType: 'process' },
    { id: 'error', label: '错误', nodeType: 'process' },
  ],
  edges: [
    { id: 'a', source: 'start', target: 'check' },
    { id: 'b', source: 'check', target: 'home', label: '是' },
    { id: 'c', source: 'check', target: 'error', label: '否' },
    { id: 'd', source: 'error', target: 'start' },
  ],
}
const inserted = insertFlowStep(state, 'check', { id: 'new', label: '新步骤', nodeType: 'process' }, 'new-edge', 'b')
assert.deepEqual(inserted.edges.find((edge) => edge.id === 'b'), { id: 'b', source: 'check', target: 'new', label: '是' })
assert.deepEqual(inserted.edges.find((edge) => edge.id === 'c'), state.edges[2])
assert.ok(inserted.edges.some((edge) => edge.source === 'new' && edge.target === 'home'))
const removed = removeFlowStep(inserted, 'new')
assert.deepEqual(removed, state)
const deletedDecision = removeFlowStep(state, 'check')
assert.ok(deletedDecision.edges.every((edge) => edge.source !== 'check' && edge.target !== 'check'))
assert.ok(deletedDecision.nodes.every((node) => node.id !== 'check'))
assert.equal(state.nodes.length, 4, 'Operations must not mutate existing undo history')
const retry = removeFlowStep(state, 'error')
assert.ok(retry.edges.some((edge) => edge.source === 'check' && edge.target === 'start' && edge.label === '否'))
const terminal = removeFlowStep(state, 'home')
assert.ok(terminal.edges.every((edge) => edge.target !== 'home'))
console.log('PASS insertion preserves branch conditions; deletion reconnects steps, handles branches/loops, and preserves history')

const single = { ...state, edges: state.edges.filter(edge => edge.id !== 'c') }
const branched = insertFlowStep(single, 'check', { id: 'other', nodeType: 'process', label: '其他' }, 'branch')
assert.deepEqual(branched.edges.slice(0, -1), single.edges)
assert.deepEqual(branched.edges.at(-1), { id: 'branch', source: 'check', target: 'other' })
