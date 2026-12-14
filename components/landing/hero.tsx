import { WalletScene } from "@/components/finance/wallet-scene"
import { LandingCtas } from "./landing-ctas"
import styles from "./landing.module.css"

export function Hero({ signupOpen }: { signupOpen: boolean }) {
  return (
    <section className={`${styles.wrap} ${styles.hero}`}>
      <div>
        <h1 className={styles.headline}>
          ¿Cuánto te <br />
          queda para <br />
          <span className="text-primary">gastar?</span>
        </h1>
        <p className={styles.lead}>
          Luca Plan ordena los avisos de tu banco y descuenta del plan lo que ya
          gastaste y los pagos que vienen. Sin pedirte claves bancarias.
        </p>
        <div className="mt-8">
          <LandingCtas signupOpen={signupOpen} />
        </div>
      </div>
      <div
        aria-hidden
        className="mx-auto aspect-[1.1] w-full max-w-xl min-[54rem]:max-w-none"
      >
        <WalletScene />
      </div>
    </section>
  )
}
