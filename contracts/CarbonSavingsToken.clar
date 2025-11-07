(define-fungible-token cst)
(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-INSUFFICIENT-BALANCE u101)
(define-constant ERR-INVALID-AMOUNT u102)
(define-constant ERR-TOKEN-LOCKED u103)
(define-constant ERR-MINT-NOT-ALLOWED u104)
(define-constant ERR-BURN-NOT-ALLOWED u105)
(define-constant ERR-TRANSFER-FAILED u106)
(define-constant ERR-MAX-SUPPLY-EXCEEDED u107)
(define-constant ERR-INVALID-RECIPIENT u108)

(define-constant MAX-SUPPLY u100000000000000)
(define-constant TOKEN-NAME "Carbon Savings Token")
(define-constant TOKEN-SYMBOL "CST")
(define-constant TOKEN-DECIMALS u6)

(define-data-var token-admin principal tx-sender)
(define-data-var total-minted uint u0)
(define-data-var mint-allowed bool true)
(define-data-var burn-allowed bool true)

(define-map token-locks
  principal
  { amount: uint, locked-until: uint }
)

(define-map approved-minters principal bool)
(define-map approved-burners principal bool)

(define-read-only (get-name)
  (ok TOKEN-NAME)
)

(define-read-only (get-symbol)
  (ok TOKEN-SYMBOL)
)

(define-read-only (get-decimals)
  (ok TOKEN-DECIMALS)
)

(define-read-only (get-balance (account principal))
  (ok (ft-get-balance cst account))
)

(define-read-only (get-total-supply)
  (ok (ft-get-supply cst))
)

(define-read-only (get-total-minted)
  (ok (var-get total-minted))
)

(define-read-only (get-max-supply)
  (ok MAX-SUPPLY)
)

(define-read-only (get-token-lock (account principal))
  (map-get? token-locks account)
)

(define-read-only (is-minter-approved (minter principal))
  (default-to false (map-get? approved-minters minter))
)

(define-read-only (is-burner-approved (burner principal))
  (default-to false (map-get? approved-burners burner))
)

(define-private (is-admin)
  (is-eq tx-sender (var-get token-admin))
)

(define-private (is-mint-allowed)
  (and (var-get mint-allowed) (or (is-admin) (is-minter-approved tx-sender)))
)

(define-private (is-burn-allowed)
  (and (var-get burn-allowed) (or (is-admin) (is-burner-approved tx-sender)))
)

(define-private (valid-amount (amount uint))
  (> amount u0)
)

(define-private (valid-recipient (recipient principal))
  (not (is-eq recipient tx-sender))
)

(define-private (check-lock (account principal))
  (match (map-get? token-locks account)
    lock (if (>= block-height (get locked-until lock))
           (begin
             (map-delete token-locks account)
             true
           )
           false)
    true
  )
)

(define-public (transfer (amount uint) (sender principal) (recipient principal) (memo (optional (buff 34))))
  (let (
    (sender-balance (ft-get-balance cst sender))
  )
    (asserts! (is-eq tx-sender sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (valid-amount amount) (err ERR-INVALID-AMOUNT))
    (asserts! (<= amount sender-balance) (err ERR-INSUFFICIENT-BALANCE))
    (asserts! (valid-recipient recipient) (err ERR-INVALID-RECIPIENT))
    (asserts! (check-lock sender) (err ERR-TOKEN-LOCKED))
    (asserts! (check-lock recipient) (err ERR-TOKEN-LOCKED))

    (try! (ft-transfer? cst amount sender recipient))
    (match memo
      data (print { event: "transfer-memo", sender: sender, recipient: recipient, amount: amount, memo: data })
      (print { event: "transfer", sender: sender, recipient: recipient, amount: amount })
    )
    (ok true)
  )
)

(define-public (mint (amount uint) (recipient principal))
  (begin
    (asserts! (is-mint-allowed) (err ERR-MINT-NOT-ALLOWED))
    (asserts! (valid-amount amount) (err ERR-INVALID-AMOUNT))
    (asserts! (valid-recipient recipient) (err ERR-INVALID-RECIPIENT))
    (let (
      (current-total (ft-get-supply cst))
      (new-total (+ current-total amount))
    )
      (asserts! (<= new-total MAX-SUPPLY) (err ERR-MAX-SUPPLY-EXCEEDED))
      (try! (ft-mint? cst amount recipient))
      (var-set total-minted (+ (var-get total-minted) amount))
      (print { event: "mint", recipient: recipient, amount: amount, total-supply: new-total })
      (ok true)
    )
  )
)

(define-public (burn (amount uint) (sender principal))
  (begin
    (asserts! (is-burn-allowed) (err ERR-BURN-NOT-ALLOWED))
    (asserts! (valid-amount amount) (err ERR-INVALID-AMOUNT))
    (asserts! (is-eq tx-sender sender) (err ERR-NOT-AUTHORIZED))
    (asserts! (>= (ft-get-balance cst sender) amount) (err ERR-INSUFFICIENT-BALANCE))
    (asserts! (check-lock sender) (err ERR-TOKEN-LOCKED))

    (try! (ft-burn? cst amount sender))
    (print { event: "burn", sender: sender, amount: amount })
    (ok true)
  )
)

(define-public (lock-tokens (amount uint) (duration-blocks uint))
  (let (
    (current-balance (ft-get-balance cst tx-sender))
    (current-lock (default-to { amount: u0, locked-until: u0 } (map-get? token-locks tx-sender)))
  )
    (asserts! (valid-amount amount) (err ERR-INVALID-AMOUNT))
    (asserts! (<= amount current-balance) (err ERR-INSUFFICIENT-BALANCE))
    (asserts! (> duration-blocks u0) (err ERR-INVALID-AMOUNT))

    (map-set token-locks tx-sender
      {
        amount: (+ (get amount current-lock) amount),
        locked-until: (+ block-height duration-blocks)
      }
    )
    (print { event: "tokens-locked", account: tx-sender, amount: amount, until: (+ block-height duration-blocks) })
    (ok true)
  )
)

(define-public (unlock-tokens)
  (let (
    (lock (unwrap! (map-get? token-locks tx-sender) (err ERR-TOKEN-LOCKED)))
  )
    (asserts! (>= block-height (get locked-until lock)) (err ERR-TOKEN-LOCKED))
    (map-delete token-locks tx-sender)
    (print { event: "tokens-unlocked", account: tx-sender, amount: (get amount lock) })
    (ok true)
  )
)

(define-public (set-admin (new-admin principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set token-admin new-admin)
    (ok true)
  )
)

(define-public (set-mint-allowed (allowed bool))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set mint-allowed allowed)
    (ok true)
  )
)

(define-public (set-burn-allowed (allowed bool))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set burn-allowed allowed)
    (ok true)
  )
)

(define-public (approve-minter (minter principal) (approved bool))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (if approved
      (map-set approved-minters minter true)
      (map-delete approved-minters minter)
    )
    (print { event: "minter-updated", minter: minter, approved: approved })
    (ok true)
  )
)

(define-public (approve-burner (burner principal) (approved bool))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (if approved
      (map-set approved-burners burner true)
      (map-delete approved-burners burner)
    )
    (print { event: "burner-updated", burner: burner, approved: approved })
    (ok true)
  )
)

(define-public (get-token-uri)
  (ok (some "https://cst.example/metadata.json"))
)