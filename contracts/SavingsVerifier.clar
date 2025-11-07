(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-PROJECT-NOT-FOUND u101)
(define-constant ERR-ALREADY-VERIFIED u102)
(define-constant ERR-INVALID-SAVINGS u103)
(define-constant ERR-ORACLE-SIGNATURE u104)
(define-constant ERR-VERIFIER-LOCKED u105)
(define-constant ERR-INSUFFICIENT-STAKE u106)
(define-constant ERR-MIN-SAVINGS-THRESHOLD u107)
(define-constant ERR-INVALID-PROJECT-STATE u108)
(define-constant ERR-MAX-VERIFICATIONS u109)

(define-constant TOKEN-MULTIPLIER u1000)
(define-constant MIN-SAVINGS-TONS u10)
(define-constant MAX-VERIFICATIONS-PER-PROJECT u3)
(define-constant ORACLE-STAKE-REQUIRED u5000000)
(define-constant VERIFIER-LOCK-BLOCKS u1440)

(define-data-var authorized-oracle principal 'ST1PQHQKV0RJXZFY1DGX8MNSNYVE3VGZJSRTPGZGM)
(define-data-var nonce uint u0)
(define-data-var total-verified-savings uint u0)
(define-data-var verification-fee uint u10000)

(define-map project-verifications
  { project-id: uint }
  {
    expected-savings: uint,
    verified-savings: (optional uint),
    verification-count: uint,
    last-verified-at: (optional uint),
    status: (string-ascii 20),
    oracle-stake: uint,
    locked-until: (optional uint)
  }
)

(define-map oracle-history
  { oracle: principal, project-id: uint }
  { verified-at: uint, savings: uint, signature-hash: (buff 32) }
)

(define-map verifier-stake
  principal
  { amount: uint, locked-until: uint }
)

(define-read-only (get-verification (project-id uint))
  (map-get? project-verifications { project-id: project-id })
)

(define-read-only (get-oracle-stake (oracle principal))
  (map-get? verifier-stake oracle)
)

(define-read-only (get-total-verified-savings)
  (ok (var-get total-verified-savings))
)

(define-read-only (validate-oracle-signature (project-id uint) (savings uint) (signature (buff 65)))
  (let (
    (message-hash (hash160 (concat (concat (to-consensus-buff? project-id) (to-consensus-buff? savings)) (to-consensus-buff? block-height))))
    (pubkey (secp256k1-recover? message-hash signature))
  )
    (match pubkey
      key (is-eq (principal-of? key) (some (var-get authorized-oracle)))
      false
    )
  )
)

(define-private (is-oracle-authorized)
  (is-eq tx-sender (var-get authorized-oracle))
)

(define-private (is-verifier-staked)
  (match (map-get? verifier-stake tx-sender)
    stake (>= (get amount stake) ORACLE-STAKE-REQUIRED)
    false
  )
)

(define-private (is-verifier-unlocked)
  (match (map-get? verifier-stake tx-sender)
    stake (or (is-none (get locked-until stake)) (< block-height (unwrap! (get locked-until stake) false)))
    true
  )
)

(define-private (lock-verifier (blocks uint))
  (map-set verifier-stake tx-sender
    (merge (default-to { amount: u0, locked-until: u0 } (map-get? verifier-stake tx-sender))
      { locked-until: (+ block-height blocks) }
    )
  )
)

(define-public (stake-as-verifier (amount uint))
  (let (
    (current (default-to { amount: u0, locked-until: u0 } (map-get? verifier-stake tx-sender)))
  )
    (asserts! (>= amount ORACLE-STAKE-REQUIRED) (err ERR-INSUFFICIENT-STAKE))
    (try! (stx-transfer? amount tx-sender (as-contract tx-sender)))
    (map-set verifier-stake tx-sender
      { amount: (+ (get amount current) amount), locked-until: (get locked-until current) }
    )
    (ok true)
  )
)

(define-public (unstake-verifier (amount uint))
  (let (
    (current (unwrap! (map-get? verifier-stake tx-sender) (err ERR-INSUFFICIENT-STAKE)))
  )
    (asserts! (is-verifier-unlocked) (err ERR-VERIFIER-LOCKED))
    (asserts! (>= (get amount current) amount) (err ERR-INSUFFICIENT-STAKE))
    (try! (as-contract (stx-transfer? amount tx-sender tx-sender)))
    (if (is-eq (- (get amount current) amount) u0)
      (map-delete verifier-stake tx-sender)
      (map-set verifier-stake tx-sender
        { amount: (- (get amount current) amount), locked-until: (get locked-until current) }
      )
    )
    (ok true)
  )
)

(define-public (submit-verification
  (project-id uint)
  (actual-savings uint)
  (signature (buff 65))
)
  (let (
    (project (unwrap! (contract-call? .ProjectRegistry.get-project project-id) (err ERR-PROJECT-NOT-FOUND)))
    (verification (default-to
      { expected-savings: u0, verified-savings: none, verification-count: u0, last-verified-at: none, status: "pending", oracle-stake: u0, locked-until: none }
      (map-get? project-verifications { project-id: project-id })
    ))
    (expected (get expected-savings project))
  )
    (asserts! (is-oracle-authorized) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-verifier-staked) (err ERR-INSUFFICIENT-STAKE))
    (asserts! (is-verifier-unlocked) (err ERR-VERIFIER-LOCKED))
    (asserts! (is-none (get verified-savings verification)) (err ERR-ALREADY-VERIFIED))
    (asserts! (>= actual-savings MIN-SAVINGS-TONS) (err ERR-MIN-SAVINGS-THRESHOLD))
    (asserts! (<= actual-savings expected) (err ERR-INVALID-SAVINGS))
    (asserts! (< (get verification-count verification) MAX-VERIFICATIONS-PER-PROJECT) (err ERR-MAX-VERIFICATIONS))
    (asserts! (validate-oracle-signature project-id actual-savings signature) (err ERR-ORACLE-SIGNATURE))

    (map-set project-verifications { project-id: project-id }
      (merge verification
        {
          verified-savings: (some actual-savings),
          verification-count: (+ (get verification-count verification) u1),
          last-verified-at: (some block-height),
          status: "verified",
          oracle-stake: ORACLE-STAKE-REQUIRED,
          locked-until: (some (+ block-height VERIFIER-LOCK-BLOCKS))
        }
      )
    )

    (var-set total-verified-savings (+ (var-get total-verified-savings) actual-savings))
    (lock-verifier VERIFIER-LOCK-BLOCKS)

    (map-set oracle-history { oracle: tx-sender, project-id: project-id }
      { verified-at: block-height, savings: actual-savings, signature-hash: (hash160 signature) }
    )

    (try! (contract-call? .CarbonSavingsToken.mint (* actual-savings TOKEN-MULTIPLIER) (as-contract tx-sender)))
    (try! (contract-call? .RewardDistributor.distribute-project-rewards project-id actual-savings))

    (print { event: "verification-submitted", project-id: project-id, savings: actual-savings, oracle: tx-sender })
    (ok true)
  )
)

(define-public (challenge-verification (project-id uint) (reason (string-ascii 200)))
  (let (
    (verification (unwrap! (map-get? project-verifications { project-id: project-id }) (err ERR-PROJECT-NOT-FOUND)))
  )
    (asserts! (is-eq (get status verification) "verified") (err ERR-INVALID-PROJECT-STATE))
    (asserts! (> (len reason) u0) (err ERR-INVALID-SAVINGS))

    (map-set project-verifications { project-id: project-id }
      (merge verification { status: "challenged" })
    )

    (print { event: "verification-challenged", project-id: project-id, challenger: tx-sender, reason: reason })
    (ok true)
  )
)

(define-public (resolve-challenge (project-id uint) (uphold bool))
  (let (
    (verification (unwrap! (map-get? project-verifications { project-id: project-id }) (err ERR-PROJECT-NOT-FOUND)))
    (oracle (var-get authorized-oracle))
  )
    (asserts! (is-eq tx-sender (contract-call? .GovernanceDAO.get-admin)) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status verification) "challenged") (err ERR-INVALID-PROJECT-STATE))

    (if uphold
      (map-set project-verifications { project-id: project-id }
        (merge verification { status: "verified" })
      )
      (begin
        (var-set total-verified-savings (- (var-get total-verified-savings) (unwrap! (get verified-savings verification) u0)))
        (try! (contract-call? .CarbonSavingsToken.burn (* (unwrap! (get verified-savings verification) u0) TOKEN-MULTIPLIER) (as-contract tx-sender)))
        (map-set project-verifications { project-id: project-id }
          (merge verification
            { verified-savings: none, status: "rejected", verification-count: (- (get verification-count verification) u1) }
          )
        )
      )
    )
    (ok true)
  )
)

(define-public (set-verification-fee (new-fee uint))
  (begin
    (asserts! (is-eq tx-sender (contract-call? .GovernanceDAO.get-admin)) (err ERR-NOT-AUTHORIZED))
    (var-set verification-fee new-fee)
    (ok true)
  )
)

(define-public (update-oracle (new-oracle principal))
  (begin
    (asserts! (is-eq tx-sender (contract-call? .GovernanceDAO.get-admin)) (err ERR-NOT-AUTHORIZED))
    (var-set authorized-oracle new-oracle)
    (ok true)
  )
)