BEGIN;

CREATE SCHEMA metric_demo;

CREATE TABLE metric_demo.users (
    user_id bigint PRIMARY KEY,
    signed_up_at timestamptz NOT NULL
);

CREATE TABLE metric_demo.events (
    event_id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES metric_demo.users(user_id),
    event_name text NOT NULL,
    event_at timestamptz NOT NULL
);

CREATE TABLE metric_demo.orders (
    order_id bigint PRIMARY KEY,
    user_id bigint NOT NULL REFERENCES metric_demo.users(user_id),
    completed_at timestamptz,
    status text NOT NULL CHECK (status IN ('pending', 'completed', 'cancelled')),
    currency text NOT NULL,
    net_amount numeric(12,2) NOT NULL,
    CHECK (status <> 'completed' OR completed_at IS NOT NULL)
);

CREATE TABLE metric_demo.ad_daily (
    day date NOT NULL,
    campaign text NOT NULL,
    impressions integer NOT NULL CHECK (impressions >= 0),
    clicks integer NOT NULL CHECK (clicks >= 0),
    spend_rub numeric(12,2) NOT NULL CHECK (spend_rub >= 0),
    PRIMARY KEY (day, campaign)
);

INSERT INTO metric_demo.users VALUES
    (1, '2026-01-02 09:00+00'),
    (2, '2026-01-02 09:30+00'),
    (3, '2026-01-03 14:00+00'),
    (4, '2026-01-05 13:15+00');

INSERT INTO metric_demo.events (user_id, event_name, event_at) VALUES
    (1, 'visit', '2026-01-02 09:00+00'),
    (2, 'visit', '2026-01-02 09:30+00'),
    (3, 'visit', '2026-01-03 14:00+00'),
    (4, 'visit', '2026-01-05 13:15+00'),
    (1, 'document_open', '2026-01-02 11:00+00'),
    (1, 'document_open', '2026-01-02 11:05+00'),
    (1, 'first_dashboard', '2026-01-02 15:00+00'),
    (1, 'document_open', '2026-01-09 09:00+00'),
    (2, 'document_open', '2026-01-10 09:30+00'),
    (3, 'first_dashboard', '2026-01-06 09:00+00'),
    (3, 'document_open', '2026-01-10 14:00+00'),
    (4, 'first_dashboard', '2026-01-12 13:15+00');

INSERT INTO metric_demo.orders VALUES
    (101, 1, '2026-01-02 10:00+00', 'completed', 'RUB', 1200),
    (102, 1, '2026-01-03 10:00+00', 'completed', 'RUB', 800),
    (103, 3, '2026-01-11 14:00+00', 'completed', 'RUB', 1000),
    (104, 3, NULL, 'cancelled', 'RUB', 600),
    (105, 4, NULL, 'pending', 'RUB', 500);

INSERT INTO metric_demo.ad_daily VALUES
    ('2026-01-02', 'Поиск', 10000, 200, 3000),
    ('2026-01-03', 'Поиск', 5000, 100, 1500),
    ('2026-01-04', 'Партнёры', 0, 0, 0);

COMMIT;
