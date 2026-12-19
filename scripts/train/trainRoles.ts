import { sha256 } from './archive.ts'
import { epochs, fitRoles, labels, roleDataset, shuffleSeed } from './roleTraining.ts'

const { samples } = roleDataset()
const model = fitRoles(samples)

export const roles = {
  content: JSON.stringify(model) + '\n',
  training: {
    algorithm: 'sparse-softmax', shuffleSeed, epochs, samples: samples.size,
    actions: labels.length - 1, features: Object.keys(model.weights).length,
    datasetSha256: sha256(JSON.stringify([...samples])),
  },
}
