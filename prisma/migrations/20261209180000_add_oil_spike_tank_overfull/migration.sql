-- Two issue kinds from the Amplified lease oil and tank gauges (Issues → Rules: oil_spike, tank_overfull).
ALTER TYPE "LeacoIssueKind" ADD VALUE 'OIL_SPIKE';
ALTER TYPE "LeacoIssueKind" ADD VALUE 'TANK_OVERFULL';
