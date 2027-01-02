import { useMemo, useState } from 'react';
import { Leaf, DollarSign, Wind, Droplets, RotateCcw } from 'lucide-react';
import { triggerMicroHapticTick } from '../utils/hapticFeedback';

interface EcoImpactCalculatorCardProps {
  todayLoggedMl: number;
  ownedBottleCount?: number;
}

export function EcoImpactCalculatorCard({
  todayLoggedMl,
  ownedBottleCount = 1,
}: EcoImpactCalculatorCardProps) {
  const defaultDailyMl = Math.max(1000, Math.min(4000, todayLoggedMl || 2000));
  const [projectedDailyMl, setProjectedDailyMl] = useState<number>(defaultDailyMl);
  const [bottlePriceUsd, setBottlePriceUsd] = useState<number>(1.75);

  const metrics = useMemo(() => {
    const mlPerPlasticBottle = 500;
    const bottlesPerDay = projectedDailyMl / mlPerPlasticBottle;
    const bottlesPerYear = Math.round(bottlesPerDay * 365);
    // ~0.082 kg CO2e per 500ml single-use PET bottle (resin + transport + disposal)
    const co2AvoidedKg = +(bottlesPerYear * 0.082).toFixed(1);
    const moneySavedUsd = Math.round(bottlesPerYear * bottlePriceUsd);
    const plasticWeightKg = +(bottlesPerYear * 0.0125).toFixed(1);
    const totalTodayBottles = +(Math.max(0, todayLoggedMl) / mlPerPlasticBottle).toFixed(1);

    return {
      bottlesPerYear,
      co2AvoidedKg,
      moneySavedUsd,
      plasticWeightKg,
      totalTodayBottles,
    };
  }, [projectedDailyMl, bottlePriceUsd, todayLoggedMl]);

  return (
    <section
      className="eco-impact-card"
      aria-label="Annual Eco-Impact and Savings Calculator"
      data-testid="eco-impact-calculator"
    >
      <div className="eco-impact-head">
        <div>
          <span className="eco-impact-eyebrow">
            <Leaf size={12} aria-hidden="true" /> Sustainability Impact
          </span>
          <h3>Single-Use Plastic &amp; Savings Calculator</h3>
        </div>
        <button
          type="button"
          className="eco-impact-reset"
          title="Sync slider to today's logged intake"
          onClick={() => {
            triggerMicroHapticTick();
            setProjectedDailyMl(Math.max(1000, Math.min(4000, todayLoggedMl || 2000)));
            setBottlePriceUsd(1.75);
          }}
        >
          <RotateCcw size={12} aria-hidden="true" /> Sync Today
        </button>
      </div>

      <div className="eco-impact-controls">
        <label className="eco-impact-slider-group">
          <div className="eco-impact-slider-top">
            <span>Daily refill goal</span>
            <strong className="tabular-nums">
              {(projectedDailyMl / 1000).toFixed(2)} L / day
            </strong>
          </div>
          <input
            type="range"
            min={500}
            max={4500}
            step={250}
            value={projectedDailyMl}
            aria-label="Daily refill goal in milliliters"
            data-testid="eco-impact-daily-slider"
            onChange={(e) => setProjectedDailyMl(Number(e.target.value))}
          />
        </label>

        <div className="eco-impact-price-row">
          <span>Avg. store bottle price</span>
          <div className="eco-impact-price-chips" role="group" aria-label="Average bottled water price">
            {[1.25, 1.75, 2.5, 3.5].map((price) => (
              <button
                key={price}
                type="button"
                aria-pressed={bottlePriceUsd === price}
                className={bottlePriceUsd === price ? 'is-active' : ''}
                onClick={() => {
                  triggerMicroHapticTick();
                  setBottlePriceUsd(price);
                }}
              >
                ${price.toFixed(2)}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="eco-impact-grid">
        <div className="eco-impact-stat is-green">
          <Droplets size={16} aria-hidden="true" />
          <strong className="tabular-nums">{metrics.bottlesPerYear.toLocaleString()}</strong>
          <span>plastic bottles avoided/yr</span>
        </div>
        <div className="eco-impact-stat is-cyan">
          <Wind size={16} aria-hidden="true" />
          <strong className="tabular-nums">{metrics.co2AvoidedKg} kg</strong>
          <span>CO₂e emissions saved/yr</span>
        </div>
        <div className="eco-impact-stat is-amber">
          <DollarSign size={16} aria-hidden="true" />
          <strong className="tabular-nums">${metrics.moneySavedUsd.toLocaleString()}</strong>
          <span>estimated savings/yr</span>
        </div>
      </div>

      <p className="eco-impact-footnote tabular-nums">
        Today’s log diverted <strong>{metrics.totalTodayBottles}</strong> single-use 500 ml bottles ({metrics.plasticWeightKg} kg PET prevented/yr across {ownedBottleCount} reusable vessel{ownedBottleCount === 1 ? '' : 's'}).
      </p>
    </section>
  );
}
