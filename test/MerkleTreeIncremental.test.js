const test = require('tape')
const crypto = require('crypto')
const SHA256 = require('crypto-js/sha256')
const { MerkleTree } = require('../dist/index')

const sha256 = data => crypto.createHash('sha256').update(data).digest()
const leaf = name => sha256(Buffer.from(String(name)))
const hex = value => JSON.stringify(value, (key, item) => item && item.type === 'Buffer' ? Buffer.from(item.data).toString('hex') : item)

const optionSets = [
  {},
  { sortPairs: true },
  { duplicateOdd: true },
  { isBitcoinTree: true },
  { sortPairs: true, duplicateOdd: true },
  { sortLeaves: true },
  { complete: true }
]

const sameTree = (t, tree, leaves, options, message) => {
  const fresh = new MerkleTree(leaves, sha256, options)
  t.equal(hex(tree.getLayers()), hex(fresh.getLayers()), message)
}

test('addLeaf and updateLeaf give the same layers as a new tree', t => {
  t.plan(optionSets.length * 2)

  for (const options of optionSets) {
    const leaves = []
    const tree = new MerkleTree([], sha256, options)
    let added = true
    for (let i = 0; i < 40; i++) {
      leaves.push(leaf(i))
      tree.addLeaf(leaf(i))
      added = added && hex(tree.getLayers()) === hex(new MerkleTree(leaves, sha256, options).getLayers())
    }
    t.ok(added, `addLeaf ${JSON.stringify(options)}`)

    let updated = true
    for (let i = 0; i < 40; i++) {
      const index = options.sortLeaves ? tree.getLeafIndex(leaves[i]) : i
      leaves[i] = leaf(`updated ${i}`)
      tree.updateLeaf(index, leaves[i])
      updated = updated && hex(tree.getLayers()) === hex(new MerkleTree(leaves, sha256, options).getLayers())
    }
    t.ok(updated, `updateLeaf ${JSON.stringify(options)}`)
  }
})

test('addLeaves gives the same layers as a new tree', t => {
  t.plan(2)

  const leaves = []
  for (let i = 0; i < 200; i++) leaves.push(leaf(i))
  const few = [leaf('a'), leaf('b'), leaf('c')]
  const many = []
  for (let i = 0; i < 300; i++) many.push(leaf(`many ${i}`))

  const tree = new MerkleTree(leaves, sha256, { sortPairs: true })
  tree.addLeaves(few)
  sameTree(t, tree, leaves.concat(few), { sortPairs: true }, 'a few leaves')
  tree.addLeaves(many)
  sameTree(t, tree, leaves.concat(few, many), { sortPairs: true }, 'many leaves')
})

test('arrays from getLeaves and getLayers do not change after addLeaf', t => {
  t.plan(3)

  const leaves = []
  for (let i = 0; i < 9; i++) leaves.push(leaf(i))
  const tree = new MerkleTree(leaves, sha256)
  const heldLeaves = tree.getLeaves()
  const heldLayers = tree.getLayers()
  const before = hex([heldLeaves, heldLayers])

  tree.addLeaf(leaf('new'))
  t.equal(hex([heldLeaves, heldLayers]), before)
  t.equal(tree.getLeaves().length, 10)
  sameTree(t, tree, leaves.concat(leaf('new')), {}, 'tree has the new leaf')
})

test('a hash function that throws does not leave stale layers', t => {
  t.plan(2)

  let fail = false
  const hashFn = data => {
    if (fail) throw new Error('hash failed')
    return sha256(data)
  }
  const leaves = []
  for (let i = 0; i < 20; i++) leaves.push(leaf(i))
  const tree = new MerkleTree(leaves, hashFn)

  fail = true
  t.throws(() => tree.addLeaves([leaf('a'), leaf('b')]))
  fail = false
  tree.addLeaf(leaf('c'))
  sameTree(t, tree, leaves.concat(leaf('a'), leaf('b'), leaf('c')), {}, 'all leaves are kept')
})

test('leaf lookups give the same index before and after the lookup map is built', t => {
  t.plan(4)

  const leaves = []
  for (let i = 0; i < 50; i++) leaves.push(leaf(i % 20))
  const tree = new MerkleTree(leaves, sha256)
  const target = leaf(3)
  const expectedProof = hex(tree.getProof(target, 43))

  let proofs = true
  let indexes = true
  let misses = true
  for (let i = 0; i < 40; i++) {
    proofs = proofs && hex(tree.getProof(target)) === expectedProof
    indexes = indexes && tree.getLeafIndex(target) === 3
    misses = misses && tree.getLeafIndex(leaf('absent')) === -1 && tree.getProof(leaf('absent')).length === 0
  }
  t.ok(proofs, 'getProof uses the last matching leaf')
  t.ok(indexes, 'getLeafIndex returns the first matching leaf')
  t.ok(misses, 'absent leaves are not found')

  tree.updateLeaf(3, leaf('changed'))
  t.equal(tree.getLeafIndex(target), 23)
})

test('a hash function that returns undefined once does not change later hashing', t => {
  t.plan(2)

  const hashFn = data => data.length ? sha256(data) : undefined
  const leaves = [leaf(1), leaf(2), leaf(3), leaf(4)]
  const tree = new MerkleTree(leaves, hashFn)
  const proof = tree.getProof(leaves[1])

  t.throws(() => tree.verify([Buffer.alloc(0)], Buffer.alloc(0), tree.getRoot()))
  t.ok(tree.verify(proof, leaves[1], tree.getRoot()))
})

test('crypto-js hash functions give the same root as a Buffer hash function', t => {
  t.plan(1)

  const leaves = []
  for (let i = 0; i < 33; i++) leaves.push(leaf(i))
  t.equal(new MerkleTree(leaves, SHA256).getHexRoot(), new MerkleTree(leaves, sha256).getHexRoot())
})

test('large trees do not overflow the call stack', t => {
  t.plan(2)

  const leaves = []
  for (let i = 0; i < 150000; i++) {
    const buffer = Buffer.alloc(32)
    buffer.writeUInt32BE(i, 0)
    leaves.push(buffer)
  }
  const cheapHash = data => data.slice(0, 32)

  const tree = new MerkleTree(leaves, cheapHash, { complete: true })
  t.equal(tree.getLayers()[0].length, 150000)
  t.ok(tree.getLayersFlat().length > 150000)
})
