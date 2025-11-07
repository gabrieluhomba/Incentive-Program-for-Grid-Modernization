(define-constant ERR-NOT-AUTHORIZED u100)
(define-constant ERR-PROJECT-EXISTS u101)
(define-constant ERR-PROJECT-NOT-FOUND u102)
(define-constant ERR-INVALID-STATUS u103)
(define-constant ERR-INVALID-SAVINGS u104)
(define-constant ERR-INVALID-TIMESTAMP u105)
(define-constant ERR-INVALID-BUDGET u106)
(define-constant ERR-INVALID-LOCATION u107)
(define-constant ERR-MAX-PROJECTS u108)
(define-constant ERR-UPDATE-NOT-ALLOWED u109)

(define-constant STATUS-PENDING "pending")
(define-constant STATUS-APPROVED "approved")
(define-constant STATUS-IMPLEMENTING "implementing")
(define-constant STATUS-COMPLETED "completed")
(define-constant STATUS-REJECTED "rejected")

(define-data-var next-project-id uint u0)
(define-data-var max-projects uint u1000)
(define-data-var admin principal tx-sender)

(define-map projects
  uint
  {
    title: (string-utf8 200),
    description: (string-utf8 1000),
    expected-savings: uint,
    budget-required: uint,
    timeline-months: uint,
    location: (string-utf8 200),
    proposer: principal,
    status: (string-ascii 20),
    created-at: uint,
    updated-at: uint,
    verification-count: uint
  }
)

(define-map projects-by-proposer
  principal
  (list 200 uint)
)

(define-read-only (get-project (project-id uint))
  (map-get? projects project-id)
)

(define-read-only (get-projects-by-proposer (proposer principal))
  (map-get? projects-by-proposer proposer)
)

(define-read-only (get-next-id)
  (ok (var-get next-project-id))
)

(define-read-only (get-project-count)
  (ok (var-get next-project-id))
)

(define-private (is-admin)
  (is-eq tx-sender (var-get admin))
)

(define-private (valid-status (status (string-ascii 20)))
  (or
    (is-eq status STATUS-PENDING)
    (is-eq status STATUS-APPROVED)
    (is-eq status STATUS-IMPLEMENTING)
    (is-eq status STATUS-COMPLETED)
    (is-eq status STATUS-REJECTED)
  )
)

(define-private (valid-savings (savings uint))
  (>= savings u10)
)

(define-private (valid-budget (budget uint))
  (>= budget u1000000)
)

(define-private (valid-timeline (months uint))
  (and (>= months u1) (<= months u60))
)

(define-private (valid-title (title (string-utf8 200)))
  (and (> (len title) u0) (<= (len title) u200))
)

(define-private (valid-description (desc (string-utf8 1000)))
  (<= (len desc) u1000)
)

(define-private (valid-location (loc (string-utf8 200)))
  (and (> (len loc) u0) (<= (len loc) u200))
)

(define-public (set-admin (new-admin principal))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (var-set admin new-admin)
    (ok true)
  )
)

(define-public (set-max-projects (new-max uint))
  (begin
    (asserts! (is-admin) (err ERR-NOT-AUTHORIZED))
    (asserts! (> new-max u0) (err ERR-INVALID-BUDGET))
    (var-set max-projects new-max)
    (ok true)
  )
)

(define-public (register-project
  (title (string-utf8 200))
  (description (string-utf8 1000))
  (expected-savings uint)
  (budget-required uint)
  (timeline-months uint)
  (location (string-utf8 200))
)
  (let (
    (project-id (var-get next-project-id))
    (current-max (var-get max-projects))
    (proposer-list (default-to (list) (map-get? projects-by-proposer tx-sender)))
  )
    (asserts! (< project-id current-max) (err ERR-MAX-PROJECTS))
    (try! (validate-title title))
    (try! (valid-description description))
    (asserts! (valid-savings expected-savings) (err ERR-INVALID-SAVINGS))
    (asserts! (valid-budget budget-required) (err ERR-INVALID-BUDGET))
    (asserts! (valid-timeline timeline-months) (err ERR-INVALID-TIMESTAMP))
    (try! (valid-location location))

    (map-set projects project-id
      {
        title: title,
        description: description,
        expected-savings: expected-savings,
        budget-required: budget-required,
        timeline-months: timeline-months,
        location: location,
        proposer: tx-sender,
        status: STATUS-PENDING,
        created-at: block-height,
        updated-at: block-height,
        verification-count: u0
      }
    )

    (map-set projects-by-proposer tx-sender
      (unwrap! (as-max-len? (append proposer-list project-id) u200) (err ERR-MAX-PROJECTS))
    )

    (var-set next-project-id (+ project-id u1))
    (print { event: "project-registered", id: project-id, proposer: tx-sender })
    (ok project-id)
  )
)

(define-public (update-project-status (project-id uint) (new-status (string-ascii 20)))
  (let (
    (project (unwrap! (map-get? projects project-id) (err ERR-PROJECT-NOT-FOUND)))
  )
    (asserts! (or (is-admin) (is-eq tx-sender (get proposer project))) (err ERR-NOT-AUTHORIZED))
    (asserts! (valid-status new-status) (err ERR-INVALID-STATUS))
    (asserts! (not (is-eq (get status project) STATUS-COMPLETED)) (err ERR-UPDATE-NOT-ALLOWED))
    (asserts! (not (is-eq (get status project) STATUS-REJECTED)) (err ERR-UPDATE-NOT-ALLOWED))

    (map-set projects project-id
      (merge project
        {
          status: new-status,
          updated-at: block-height
        }
      )
    )

    (print { event: "status-updates", id: project-id, status: new-status })
    (ok true)
  )
)

(define-public (update-project-details
  (project-id uint)
  (title (string-utf8 200))
  (description (string-utf8 1000))
  (expected-savings uint)
  (budget-required uint)
  (timeline-months uint)
  (location (string-utf8 200))
)
  (let (
    (project (unwrap! (map-get? projects project-id) (err ERR-PROJECT-NOT-FOUND)))
  )
    (asserts! (is-eq tx-sender (get proposer project)) (err ERR-NOT-AUTHORIZED))
    (asserts! (is-eq (get status project) STATUS-PENDING) (err ERR-UPDATE-NOT-ALLOWED))

    (try! (validate-title title))
    (try! (valid-description description))
    (asserts! (valid-savings expected-savings) (err ERR-INVALID-SAVINGS))
    (asserts! (valid-budget budget-required) (err ERR-INVALID-BUDGET))
    (asserts! (valid-timeline timeline-months) (err ERR-INVALID-TIMESTAMP))
    (try! (valid-location location))

    (map-set projects project-id
      (merge project
        {
          title: title,
          description: description,
          expected-savings: expected-savings,
          budget-required: budget-required,
          timeline-months: timeline-months,
          location: location,
          updated-at: block-height
        }
      )
    )

    (print { event: "project-updated", id: project-id })
    (ok true)
  )
)

(define-public (increment-verification-count (project-id uint))
  (let (
    (project (unwrap! (map-get? projects project-id) (err ERR-PROJECT-NOT-FOUND)))
  )
    (asserts! (is-eq (get status project) STATUS-COMPLETED) (err ERR-INVALID-STATUS))
    (map-set projects project-id
      (merge project
        {
          verification-count: (+ (get verification-count project) u1),
          updated-at: block-height
        }
      )
    )
    (ok true)
  )
)

(define-public (get-projects-in-range (start uint) (end uint))
  (ok (filter
    (lambda (id) (and (>= id start) (<= id end)))
    (list u0 u1 u2 u3 u4 u5 u6 u7 u8 u9)
  ))
)