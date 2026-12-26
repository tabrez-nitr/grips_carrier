import Link from "next/link";

export default function NotFound() {
  return (
    <div className="min-h-screen bg-white flex items-center justify-center p-6">
      <div className="max-w-md w-full border border-[#e2e4e8] bg-[#f7f7f8] rounded-lg p-6 text-center">
        <img
          src="/logo.png?v=5"
          alt="Grips Carrier"
          className="w-10 h-10 rounded-lg object-cover shadow-xs mx-auto mb-3"
        />
        <p className="text-xs font-semibold uppercase tracking-wide text-[#525866]">
          404
        </p>
        <h1 className="mt-1 text-xl font-bold text-[#1a1d20]">Page not found</h1>
        <p className="mt-2 text-sm text-[#525866]">
          The page you requested does not exist in Grips Carrier.
        </p>
        <Link
          href="/"
          className="btn-primary inline-flex items-center justify-center px-4 py-2 text-sm mt-5 no-underline"
        >
          Go to Register
        </Link>
      </div>
    </div>
  );
}
