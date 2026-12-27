// Bounded exhaustive checks. They use a hash that cannot collide: each new
// input gets the next number. A check that passes here holds for every tree
// and proof in the stated bounds, for any hash function without collisions.
const test = require('tape')
const { MerkleTree } = require('../dist/index')

const makeHash = () => {
  const ids = new Map()
  return data => {
    const key = Buffer.from(data).toString('latin1')
    if (!ids.has(key)) ids.set(key, ids.size + 1)
    const out = Buffer.alloc(9)
    // An odd multiplier gives each number its own value, in no useful order.
    out.writeUInt32BE(Math.imul(ids.get(key), 0x9e3779b1) >>> 0, 0)
    out.writeUInt32BE(ids.get(key), 4)
    out[8] = 2
    return out
  }
}

const leaf = index => {
  const out = Buffer.alloc(9)
  out.writeUInt32BE(Math.imul(index + 1, 0x85ebca6b) >>> 0, 0)
  out.writeUInt32BE(index + 1, 4)
  out[8] = 1
  return out
}

const key = value => value.toString('latin1')
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const flags = ['sortPairs', 'duplicateOdd', 'isBitcoinTree', 'sortLeaves', 'complete', 'hashLeaves', 'fill']
const optionSets = []
for (let mask = 0; mask < (1 << flags.length); mask++) {
  const options = {}
  flags.forEach((flag, bit) => {
    if (mask & (1 << bit)) options[flag] = true
  })
  const incompatible = options.complete && (options.isBitcoinTree || options.duplicateOdd)
  if (!incompatible) optionSets.push(options)
}

const build = (leaves, options, hashFn) => {
  const treeOptions = Object.assign({}, options)
  delete treeOptions.fill
  if (options.fill) treeOptions.fillDefaultHash = Buffer.from('ffffffff00000000', 'hex')
  return new MerkleTree(leaves, hashFn, treeOptions)
}

test('every leaf of every tree up to 33 leaves has a proof that verifies', t => {
  let trees = 0
  let failures = 0
  for (const options of optionSets) {
    for (let count = 0; count <= 33; count++) {
      const leaves = []
      for (let i = 0; i < count; i++) leaves.push(leaf(i))
      const tree = build(leaves, options, makeHash())
      const stored = tree.getLeaves()
      const root = tree.getRoot()
      const all = tree.getProofs()
      trees++

      for (let index = 0; index < stored.length; index++) {
        const proof = tree.getProof(stored[index], index)
        // In a duplicateOdd tree, a proof for a node that was hashed with
        // itself starts from that hash, so it does not verify from the leaf.
        const startsAboveLeaf = options.duplicateOdd && !options.isBitcoinTree && proof.length < tree.getDepth()
        if (!startsAboveLeaf && !tree.verify(proof, stored[index], root)) failures++
        if (!same(all[index], proof)) failures++
        // fill values are equal, so only the caller's leaves have one index
        if (index < count) {
          if (!same(tree.getProof(stored[index]), proof)) failures++
          if (tree.getLeafIndex(stored[index]) !== index) failures++
        }
      }
    }
  }

  t.equal(failures, 0, `${trees} trees`)
  t.end()
})

test('addLeaf, addLeaves, updateLeaf and removeLeaf give the same tree as a new build', t => {
  let steps = 0
  let failures = 0
  for (const options of optionSets) {
    const hashFn = makeHash()
    const leaves = []
    const tree = build([], options, hashFn)
    const check = () => {
      steps++
      if (!same(tree.getLayers(), build(leaves, options, hashFn).getLayers())) failures++
    }

    for (let i = 0; i < 34; i++) {
      leaves.push(leaf(i))
      tree.addLeaf(leaf(i))
      check()
    }

    for (let i = 0; i < 34; i += 3) {
      const index = options.hashLeaves || options.sortLeaves ? tree.getLeafIndex(options.hashLeaves ? hashFn(leaves[i]) : leaves[i]) : i
      leaves[i] = leaf(100 + i)
      tree.updateLeaf(index, leaf(100 + i))
      check()
    }

    for (let i = 0; i < 5; i++) {
      const more = [leaf(200 + i * 3), leaf(201 + i * 3), leaf(202 + i * 3)]
      leaves.push(...more)
      tree.addLeaves(more)
      check()
    }

    while (leaves.length > 0) {
      const at = (leaves.length * 7) % leaves.length
      const stored = options.hashLeaves ? hashFn(leaves[at]) : leaves[at]
      leaves.splice(at, 1)
      tree.removeLeaf(tree.getLeafIndex(stored))
      check()
    }
  }

  t.equal(failures, 0, `${steps} steps`)
  t.end()
})

test('verify accepts a proof only when it is a real path from a node to the root', t => {
  // Every proof of up to 3 items, built from every node of the tree and one
  // value that is not in the tree, for every tree of up to 5 leaves.
  let proofs = 0
  let accepted = 0
  let failures = 0
  const soundSets = optionSets.filter(options => !options.hashLeaves && !options.fill && !options.sortLeaves)

  for (const options of soundSets) {
    for (let count = 1; count <= 5; count++) {
      const leaves = []
      for (let i = 0; i < count; i++) leaves.push(leaf(i))
      const tree = build(leaves, options, makeHash())
      const layers = tree.getLayers()
      const root = tree.getRoot()

      // parents.get(left + right) is the node above that pair
      const parents = new Map()
      const completeLimit = options.complete && !Number.isInteger(Math.log2(count)) ? 2 * count - 2 ** Math.ceil(Math.log2(count)) : count
      for (let level = 0; level + 1 < layers.length; level++) {
        const nodes = layers[level]
        const limit = level === 0 ? completeLimit : nodes.length
        for (let i = 0; i < limit; i += 2) {
          const lonely = i + 1 === nodes.length
          if (lonely && !options.duplicateOdd && !options.isBitcoinTree) continue
          const right = lonely ? nodes[i] : nodes[i + 1]
          parents.set(key(nodes[i]) + key(right), layers[level + 1][i >> 1])
          if (options.sortPairs) parents.set(key(right) + key(nodes[i]), layers[level + 1][i >> 1])
        }
      }

      const isRealPath = (target, proof) => {
        let current = target
        for (const item of proof) {
          const pair = item.position === 'left' ? key(item.data) + key(current) : key(current) + key(item.data)
          if (!parents.has(pair)) return false
          current = parents.get(pair)
        }
        return current.equals(root)
      }

      const values = [Buffer.from('eeeeeeee00000000', 'hex')]
      const seen = new Set()
      for (const layer of layers) {
        for (const node of layer) {
          if (!seen.has(key(node))) {
            seen.add(key(node))
            values.push(node)
          }
        }
      }

      const items = []
      for (const data of values) {
        items.push({ position: 'left', data })
        if (!options.sortPairs) items.push({ position: 'right', data })
      }

      const walk = proof => {
        for (const target of values) {
          proofs++
          const result = tree.verify(proof, target, root)
          if (result) accepted++
          if (result !== isRealPath(target, proof)) failures++
        }
        if (proof.length < 3) {
          for (const item of items) walk(proof.concat(item))
        }
      }
      walk([])
    }
  }

  t.equal(failures, 0, `${proofs} proofs, ${accepted} accepted`)
  t.end()
})

test('verifyMultiProofWithFlags accepts leaves only when every one is a node of the tree', t => {
  // Every input of up to 2 leaves, 2 proof items and 3 flags, built from every
  // node of the tree and one value that is not in the tree, for every sorted
  // tree of up to 4 leaves. formal/MerkleProofSoundness.tla has the proof for
  // trees and inputs of any size.
  let inputs = 0
  let accepted = 0
  let failures = 0

  for (let count = 1; count <= 4; count++) {
    const leaves = []
    for (let i = 0; i < count; i++) leaves.push(leaf(i))
    const tree = build(leaves, { sortPairs: true }, makeHash())
    const root = tree.getRoot()
    const nodes = new Set()
    const values = [Buffer.from('eeeeeeee00000000', 'hex')]
    for (const layer of tree.getLayers()) {
      for (const node of layer) {
        if (!nodes.has(key(node))) {
          nodes.add(key(node))
          values.push(node)
        }
      }
    }

    const lists = max => {
      let all = [[]]
      let last = [[]]
      for (let length = 1; length <= max; length++) {
        const next = []
        for (const list of last) {
          for (const value of values) next.push(list.concat([value]))
        }
        all = all.concat(next)
        last = next
      }
      return all
    }

    const flagLists = [[true], [false], [true, true], [true, false], [false, true], [false, false]]
    for (let mask = 0; mask < 8; mask++) flagLists.push([!!(mask & 1), !!(mask & 2), !!(mask & 4)])

    for (const proofLeaves of lists(2)) {
      for (const proof of lists(2)) {
        for (const proofFlags of flagLists) {
          inputs++
          if (tree.verifyMultiProofWithFlags(root, proofLeaves, proof, proofFlags)) {
            accepted++
            if (!proofLeaves.every(value => nodes.has(key(value)))) failures++
          }
        }
      }
    }
  }

  t.ok(accepted > 0, `${accepted} of ${inputs} inputs accepted`)
  t.equal(failures, 0)
  t.end()
})
