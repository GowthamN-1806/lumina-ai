import React, { useState, useRef, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import {
  Menu, X, Sun, Moon, GraduationCap, LayoutDashboard, Compass as CompassIcon, Info,
  LogIn, UserPlus, User, LogOut, ChevronDown, ClipboardCheck
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { useAuth } from "../context/AuthContext";

interface NavbarProps {
  activeTab: string;
  setActiveTab: (tab: string) => void;
  darkMode: boolean;
  toggleDarkMode: () => void;
}

export default function Navbar({ activeTab, setActiveTab, darkMode, toggleDarkMode }: NavbarProps) {
  const navigate = useNavigate();
  const { user, profile, loading, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [hoveredTab, setHoveredTab] = useState<string | null>(null);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (accountMenuRef.current && !accountMenuRef.current.contains(event.target as Node)) {
        setAccountMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  const displayName =
    profile?.full_name ||
    user?.user_metadata?.full_name ||
    user?.user_metadata?.name ||
    user?.email?.split("@")[0] ||
    "Scholar";
  const avatarUrl = profile?.avatar_url || user?.user_metadata?.avatar_url || user?.user_metadata?.picture || null;
  const initials = displayName
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part: string) => part[0]?.toUpperCase())
    .join("");

  const handleSignOut = async () => {
    setAccountMenuOpen(false);
    setMobileMenuOpen(false);
    await signOut();
    navigate("/");
  };

  const navItems = [
    { id: "home", label: "Home", icon: GraduationCap },
    { id: "recommend", label: "Recommend", icon: CompassIcon },
    { id: "assessments", label: "Assessments", icon: ClipboardCheck },
    { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
    { id: "about", label: "About", icon: Info },
  ];

  return (
    <header className="fixed top-0 left-0 right-0 z-50 w-full border-b border-[var(--border)] bg-[var(--surface)]/85 backdrop-blur-2xl transition-all duration-300 shadow-[var(--shadow-sm)]">
      <div className="max-w-[1536px] 2xl:max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-10 h-20 sm:h-22 flex items-center justify-between">
        
        {/* Left: Brand / Logo */}
        <div 
          onClick={() => { setActiveTab("home"); setMobileMenuOpen(false); }}
          className="flex items-center space-x-3.5 cursor-pointer group shrink-0"
        >
          <div className="relative h-11 w-11 sm:h-12 sm:w-12 rounded-2xl overflow-hidden shadow-lg shadow-primary/25 border border-primary/30 group-hover:scale-108 transition-all duration-300 bg-[#050816] flex items-center justify-center">
            <img 
              src="/lumina-logo.png" 
              alt="Lumina AI Logo" 
              className="h-full w-full object-cover group-hover:brightness-110 transition-all duration-300" 
            />
          </div>
          <span className="font-sans font-extrabold text-xl sm:text-2xl tracking-tight text-[var(--text-primary)] group-hover:text-primary transition-colors duration-200">
            Lumina <span className="text-gradient">AI</span>
          </span>
        </div>

        {/* Center: Desktop Large Segmented Navigation Tabs */}
        <nav 
          onMouseLeave={() => setHoveredTab(null)}
          className="hidden md:flex items-center p-1.5 lg:p-2 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] shadow-inner"
        >
          {navItems.map((item) => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            const isHovered = hoveredTab === item.id;

            return (
              <button
                key={item.id}
                id={`nav-link-${item.id}`}
                onClick={() => setActiveTab(item.id)}
                onMouseEnter={() => setHoveredTab(item.id)}
                className={`relative group flex items-center space-x-2.5 px-5 lg:px-7 py-2.5 lg:py-3 rounded-xl text-base lg:text-lg font-bold tracking-wide transition-all duration-200 cursor-pointer ${
                  isActive
                    ? "text-[var(--text-primary)]"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                {/* Active Tab Spring Indicator */}
                {isActive && (
                  <motion.div
                    layoutId="navbarActiveIndicator"
                    className="absolute inset-0 bg-[var(--surface)] rounded-xl border border-[var(--border)] shadow-md"
                    transition={{ type: "spring", stiffness: 450, damping: 35 }}
                  />
                )}

                {/* Subtle Hover Spotlight Pill */}
                {isHovered && !isActive && (
                  <motion.div
                    layoutId="navbarHoverIndicator"
                    className="absolute inset-0 bg-[var(--surface)]/60 rounded-xl border border-primary/20"
                    transition={{ type: "spring", stiffness: 400, damping: 30 }}
                  />
                )}

                {/* Animated Icon */}
                <Icon 
                  className={`h-5 w-5 lg:h-5.5 lg:w-5.5 relative z-10 transition-transform duration-200 group-hover:scale-115 group-hover:-translate-y-0.5 ${
                    isActive ? "text-primary font-extrabold" : "text-[var(--text-muted)] group-hover:text-primary"
                  }`} 
                />

                {/* Tab Label */}
                <span className={`relative z-10 transition-colors duration-200 ${isActive ? "text-[var(--text-primary)]" : "group-hover:text-[var(--text-primary)]"}`}>
                  {item.label}
                </span>
              </button>
            );
          })}
        </nav>

        {/* Right: Auth Controls, Theme Toggle & Mobile Menu */}
        <div className="flex items-center space-x-2.5 sm:space-x-3 shrink-0">
          {/* Desktop Auth Controls */}
          <div className="hidden md:flex items-center space-x-2">
            {loading ? (
              <div className="h-10 w-24 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] animate-pulse" />
            ) : user ? (
              <div className="relative" ref={accountMenuRef}>
                <button
                  id="account-menu-btn"
                  onClick={() => setAccountMenuOpen((prev) => !prev)}
                  className="flex items-center space-x-2 pl-1.5 pr-3 py-1.5 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] hover:border-primary/40 transition-all cursor-pointer shadow-sm"
                  aria-label="Account menu"
                >
                  {avatarUrl ? (
                    <img
                      src={avatarUrl}
                      alt={displayName}
                      className="h-8 w-8 rounded-xl object-cover border border-primary/30"
                      referrerPolicy="no-referrer"
                    />
                  ) : (
                    <div className="h-8 w-8 rounded-xl bg-gradient-to-tr from-primary to-secondary flex items-center justify-center text-white text-xs font-extrabold">
                      {initials || "S"}
                    </div>
                  )}
                  <span className="hidden lg:inline text-sm font-bold text-[var(--text-primary)] max-w-[120px] truncate">
                    {displayName}
                  </span>
                  <ChevronDown className={`h-4 w-4 text-[var(--text-muted)] transition-transform ${accountMenuOpen ? "rotate-180" : ""}`} />
                </button>

                <AnimatePresence>
                  {accountMenuOpen && (
                    <motion.div
                      initial={{ opacity: 0, y: 8, scale: 0.96 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 6, scale: 0.96 }}
                      transition={{ duration: 0.16 }}
                      className="absolute right-0 mt-2.5 w-60 rounded-2xl bg-[var(--surface-secondary)] border border-[var(--border)] shadow-[var(--shadow-lg)] p-2 z-50 backdrop-blur-2xl"
                    >
                      <div className="px-3 py-2.5 border-b border-[var(--border)] mb-1">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">{displayName}</p>
                        <p className="text-xs text-[var(--text-muted)] truncate">{user.email}</p>
                      </div>
                      <button
                        onClick={() => {
                          setAccountMenuOpen(false);
                          navigate("/profile");
                        }}
                        className="w-full flex items-center space-x-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-[var(--text-primary)] hover:bg-primary/10 hover:text-primary transition-colors cursor-pointer"
                      >
                        <User className="h-4 w-4" />
                        <span>My Profile</span>
                      </button>
                      <button
                        onClick={handleSignOut}
                        className="w-full flex items-center space-x-2.5 px-3 py-2.5 rounded-xl text-sm font-semibold text-rose-500 hover:bg-rose-500/10 transition-colors cursor-pointer"
                      >
                        <LogOut className="h-4 w-4" />
                        <span>Sign Out</span>
                      </button>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            ) : (
              <>
                <button
                  id="nav-signin-btn"
                  onClick={() => navigate("/login")}
                  className="flex items-center space-x-2 px-4.5 lg:px-5 py-2.5 lg:py-3 rounded-xl text-sm lg:text-[15px] font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)] hover:border-primary/50 hover:bg-primary/5 hover:text-primary transition-all cursor-pointer shadow-sm"
                >
                  <LogIn className="h-4.5 w-4.5" />
                  <span>Sign In</span>
                </button>
                <button
                  id="nav-signup-btn"
                  onClick={() => navigate("/signup")}
                  className="hidden lg:flex items-center space-x-2 px-5 py-2.5 lg:py-3 btn-premium-primary text-sm lg:text-[15px] font-bold shadow-md shadow-primary/25"
                >
                  <UserPlus className="h-4.5 w-4.5" />
                  <span>Sign Up</span>
                </button>
              </>
            )}
          </div>

          {/* Theme Toggle Button */}
          <button
            id="theme-toggle-desktop"
            onClick={toggleDarkMode}
            className="p-3 rounded-2xl bg-[var(--surface-secondary)] hover:bg-primary/10 text-[var(--text-primary)] border border-[var(--border)] transition-all duration-200 cursor-pointer hover:scale-108 hover:border-primary/40 shadow-sm"
            aria-label={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
            title={darkMode ? "Switch to Light Mode" : "Switch to Dark Mode"}
          >
            {darkMode ? (
              <Sun className="h-5 w-5 text-warning transition-transform duration-300 hover:rotate-45" />
            ) : (
              <Moon className="h-5 w-5 text-primary transition-transform duration-300 hover:-rotate-12" />
            )}
          </button>

          {/* Mobile Menu Toggle */}
          <button
            id="mobile-menu-btn"
            onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
            className="md:hidden p-3 rounded-2xl text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)] hover:bg-primary/10 transition-colors cursor-pointer"
            aria-label="Main menu"
          >
            {mobileMenuOpen ? <X className="h-6 w-6" /> : <Menu className="h-6 w-6" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.25 }}
            className="md:hidden border-t border-[var(--border)] bg-[var(--surface)]/95 backdrop-blur-2xl px-4 py-4 shadow-2xl overflow-hidden"
          >
            <div className="flex flex-col space-y-2">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    id={`mobile-nav-link-${item.id}`}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`flex items-center space-x-3.5 w-full px-5 py-3.5 rounded-2xl text-base font-bold transition-all ${
                      isActive
                        ? "bg-primary text-white shadow-lg shadow-primary/30"
                        : "text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--surface-secondary)]"
                    }`}
                  >
                    <Icon className="h-5 w-5" />
                    <span>{item.label}</span>
                  </button>
                );
              })}

              <div className="pt-3 mt-2 border-t border-[var(--border)] space-y-2">
                {user ? (
                  <>
                    <div className="px-4 py-2 flex items-center space-x-3">
                      {avatarUrl ? (
                        <img
                          src={avatarUrl}
                          alt={displayName}
                          className="h-9 w-9 rounded-xl object-cover border border-primary/30"
                          referrerPolicy="no-referrer"
                        />
                      ) : (
                        <div className="h-9 w-9 rounded-xl bg-gradient-to-tr from-primary to-secondary flex items-center justify-center text-white text-xs font-extrabold">
                          {initials || "S"}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[var(--text-primary)] truncate">{displayName}</p>
                        <p className="text-xs text-[var(--text-muted)] truncate">{user.email}</p>
                      </div>
                    </div>
                    <button
                      onClick={() => {
                        setMobileMenuOpen(false);
                        navigate("/profile");
                      }}
                      className="flex items-center space-x-3.5 w-full px-5 py-3 rounded-2xl text-base font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)]"
                    >
                      <User className="h-5 w-5 text-primary" />
                      <span>My Profile</span>
                    </button>
                    <button
                      onClick={handleSignOut}
                      className="flex items-center space-x-3.5 w-full px-5 py-3 rounded-2xl text-base font-bold text-rose-500 bg-rose-500/10 border border-rose-500/20"
                    >
                      <LogOut className="h-5 w-5" />
                      <span>Sign Out</span>
                    </button>
                  </>
                ) : (
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => {
                        setMobileMenuOpen(false);
                        navigate("/login");
                      }}
                      className="flex items-center justify-center space-x-2 py-3 rounded-2xl text-sm font-bold text-[var(--text-primary)] bg-[var(--surface-secondary)] border border-[var(--border)]"
                    >
                      <LogIn className="h-4 w-4" />
                      <span>Sign In</span>
                    </button>
                    <button
                      onClick={() => {
                        setMobileMenuOpen(false);
                        navigate("/signup");
                      }}
                      className="flex items-center justify-center space-x-2 py-3 btn-premium-primary text-sm font-bold"
                    >
                      <UserPlus className="h-4 w-4" />
                      <span>Sign Up</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </header>
  );
}
