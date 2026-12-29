const test = require('tape')
const crypto = require('crypto')
const { MerkleTree, MerkleSumTree, IncrementalMerkleTree } = require('../dist/index')

const sha256 = data => crypto.createHash('sha256').update(data).digest()
const leaf = name => sha256(Buffer.from(String(name)))
const hex = value => JSON.stringify(value, (key, item) => item && item.type === 'Buffer' ? Buffer.from(item.data).toString('hex') : item)

test('hashLeaves hashes each leaf once when the tree changes', t => {
  t.plan(5)

  const values = ['a', 'b', 'c', 'd', 'e']
  const tree = new MerkleTree(values.slice(0, 3), sha256, { hashLeaves: true })
  tree.addLeaf('d')
  tree.addLeaves(['e'])
  t.equal(hex(tree.getLayers()), hex(new MerkleTree(values, sha256, { hashLeaves: true }).getLayers()), 'addLeaf and addLeaves')

  tree.updateLeaf(1, 'B')
  t.equal(hex(tree.getLayers()), hex(new MerkleTree(['a', 'B', 'c', 'd', 'e'], sha256, { hashLeaves: true }).getLayers()), 'updateLeaf')

  t.equal(hex(tree.removeLeaf(0)), hex(sha256('a')), 'removeLeaf returns the stored leaf')
  t.equal(hex(tree.getLayers()), hex(new MerkleTree(['B', 'c', 'd', 'e'], sha256, { hashLeaves: true }).getLayers()), 'removeLeaf')

  const copy = MerkleTree.unmarshalTree(MerkleTree.marshalTree(tree), sha256, { hashLeaves: true })
  t.equal(copy.getHexRoot(), tree.getHexRoot(), 'unmarshalTree keeps the root')
})

test('fillDefaultHash keeps the number of leaves the caller gave', t => {
  t.plan(6)

  const fill = leaf('fill')
  const options = { fillDefaultHash: fill }
  const leaves = [leaf(0), leaf(1), leaf(2)]
  const tree = new MerkleTree(leaves, sha256, options)
  t.equal(tree.getLeafCount(), 4)

  tree.addLeaf(leaf(3))
  t.equal(tree.getLeafCount(), 4, 'the fourth leaf takes the place of the fill value')
  tree.addLeaf(leaf(4))
  t.equal(tree.getLeafCount(), 8, 'the fifth leaf doubles the tree once')
  for (let i = 5; i < 8; i++) tree.addLeaf(leaf(i))
  t.equal(tree.getLeafCount(), 8)

  const all = []
  for (let i = 0; i < 8; i++) all.push(leaf(i))
  t.equal(hex(tree.getLayers()), hex(new MerkleTree(all, sha256, options).getLayers()))

  tree.removeLeaf(7)
  t.equal(hex(tree.getLayers()), hex(new MerkleTree(all.slice(0, 7), sha256, options).getLayers()), 'removeLeaf fills the empty place again')
})

test('leaf indices must be whole numbers inside the tree', t => {
  t.plan(6)

  const tree = new MerkleTree([leaf(0), leaf(1), leaf(2)], sha256)
  const root = tree.getHexRoot()
  for (const index of [1.5, null, '1', -1, 3]) {
    t.throws(() => tree.updateLeaf(index, leaf('x')))
  }
  t.equal(tree.getHexRoot(), root)
})

test('getLeaves(values) finds every value in a tree with sorted leaves', t => {
  t.plan(2)

  const leaves = []
  for (let i = 0; i < 20; i++) leaves.push(leaf(i))
  const tree = new MerkleTree(leaves, sha256, { sortLeaves: true })
  const values = [leaves[7], leaves[0], leaves[19], leaves[3]]
  const order = hex(values)

  t.equal(tree.getLeaves(values).length, 4)
  t.equal(hex(values), order, 'the given array is not sorted in place')
})

test('getHexProofs returns one hex proof for each leaf', t => {
  t.plan(1)

  const leaves = [leaf(0), leaf(1), leaf(2), leaf(3), leaf(4)]
  const tree = new MerkleTree(leaves, sha256)
  t.deepEqual(tree.getHexProofs(), leaves.map((item, index) => tree.getHexProof(item, index)))
})

test('verifyMultiProof rejects indices that are outside the tree or given twice', t => {
  t.plan(6)

  const leaves = [leaf(0), leaf(1), leaf(2), leaf(3)]
  const tree = new MerkleTree(leaves, sha256, { complete: true })
  const root = tree.getRoot()
  const forged = leaf('not in the tree')

  // Indices 4 and 5 of a tree with 4 leaves are the children of leaf 0.
  const layers = tree.getLayers()
  const proof = [layers[1][1]]
  t.false(tree.verifyMultiProof(root, [0, 4, 5], [forged, layers[0][0], layers[0][1]], 4, proof), 'index outside the tree')
  t.false(tree.verifyMultiProof(root, [0, 0], [leaves[0], leaves[0]], 4, tree.getMultiProof([0])), 'index given twice')
  t.false(tree.verifyMultiProof(root, [], [], 4, []), 'no leaves')
  t.false(tree.verifyMultiProof(root, [0], [leaves[0], leaves[1]], 4, tree.getMultiProof([0])), 'more leaves than indices')
  t.false(tree.verifyMultiProof(root, [0], [leaves[0]], 0, tree.getMultiProof([0])), 'no leaf count')
  t.true(tree.verifyMultiProof(root, [0, 3], [leaves[0], leaves[3]], 4, tree.getMultiProof([0, 3])), 'a valid proof still verifies')
})

test('verifyMultiProofWithFlags rejects proofs that leave values unused', t => {
  t.plan(4)

  const leaves = [leaf(0), leaf(1), leaf(2), leaf(3)].sort(Buffer.compare)
  const tree = new MerkleTree(leaves, sha256, { sort: true })
  const root = tree.getRoot()
  const proofLeaves = [leaves[0], leaves[1]]
  const proof = tree.getMultiProof(proofLeaves)
  const flags = tree.getProofFlags(proofLeaves, proof)

  t.true(tree.verifyMultiProofWithFlags(root, proofLeaves, proof, flags))
  t.false(tree.verifyMultiProofWithFlags(root, proofLeaves.concat(leaf('extra')), proof, flags), 'a leaf that is never hashed')
  t.false(tree.verifyMultiProofWithFlags(root, proofLeaves, proof.concat(leaf('extra')), flags), 'a proof item that is never hashed')
  t.false(tree.verifyMultiProofWithFlags(root, [leaf('extra')], [], []), 'no hashes and a leaf that is not the root')
})

test('MerkleSumTree needs at least one leaf', t => {
  t.plan(1)
  t.throws(() => new MerkleSumTree([], sha256))
})

test('IncrementalMerkleTree holds arity to the power of depth leaves', t => {
  t.plan(2)

  const hashFn = values => BigInt('0x' + sha256(Buffer.from(values.join(','))).toString('hex'))
  const tree = new IncrementalMerkleTree(hashFn, { depth: 3, arity: 2, zeroValue: BigInt(0) })
  t.equal(tree.getMaxLeaves(), 8)
  for (let i = 0; i < 8; i++) tree.insert(BigInt(i + 1))
  t.throws(() => tree.insert(BigInt(9)))
})
