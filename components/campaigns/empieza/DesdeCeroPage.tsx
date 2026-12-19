import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight } from 'lucide-react';
import { EmpiezaLayout } from './EmpiezaLayout';

export const DesdeCeroPage: React.FC = () => {
  return (
    <EmpiezaLayout
      pageTitle="Empieza tu Negocio Digital Desde Cero | Aprende.Marketing"
      metaDescription="Aprende y construye tu primer negocio digital desde cero con proyectos guiados, herramientas de marketing e inteligencia artificial en Aprende.Marketing."
      ctaLabel="Crear cuenta gratis"
      ctaHref="/register"
    >
      <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6 lg:py-28">
        <div className="max-w-3xl">
          <p className="text-sm font-medium text-[#FF5A1F]">
            Emprendimiento digital · Ruta guiada paso a paso
          </p>
          <h1 className="mt-4 text-balance text-4xl font-extrabold tracking-tight text-white sm:text-5xl lg:text-6xl">
            Construye tu negocio digital desde cero con un mapa claro de ejecución
          </h1>
          <p className="mt-6 max-w-2xl text-base leading-relaxed text-neutral-300 sm:text-lg">
            Elige un proyecto listo para trabajar, crea tu página de captura y publica tus primeros
            contenidos guiado por herramientas diseñadas para quienes comienzan.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-4">
            <Link
              to="/register"
              className="inline-flex min-h-[48px] items-center gap-2 whitespace-nowrap rounded-lg bg-[#FF5A1F] px-6 py-3 text-base font-semibold text-white transition-colors duration-150 hover:bg-[#D94A1E] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FF5A1F] focus-visible:ring-offset-2 focus-visible:ring-offset-[#0B0B0B]"
            >
              <span>Crear mi cuenta gratis</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
            <Link
              to="/login"
              className="inline-flex min-h-[48px] items-center whitespace-nowrap rounded-lg border border-white/15 px-6 py-3 text-base font-medium text-neutral-200 transition-colors duration-150 hover:border-white/30 hover:text-white"
            >
              Ya tengo cuenta
            </Link>
          </div>
        </div>
      </section>
    </EmpiezaLayout>
  );
};

export default DesdeCeroPage;
