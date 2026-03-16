// Supabase Authentication Module
const SUPABASE_URL = "https://stpkzsbtldctqqvjdedx.supabase.co";
const SUPABASE_ANON_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InN0cGt6c2J0bGRjdHFxdmpkZWR4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzE5NDcxNTcsImV4cCI6MjA4NzUyMzE1N30.fc7fC9aEifRJfa_hdLfc1ZVDsXw57hedQRxd2We2uIE";

const { createClient } = supabase;
const supabaseClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

// Get the base URL for redirects
function getBaseUrl() {
    // Check if we're on GitHub Pages
    if (window.location.hostname.includes('github.io')) {
        const pathParts = window.location.pathname.split('/');
        if (pathParts.length > 1) {
            return `${window.location.origin}${window.location.pathname.replace(/\/[^\/]*$/, '/')}`;
        }
    }
    // Local development - try to detect the port
    const port = window.location.port ? `:${window.location.port}` : '';
    return `${window.location.protocol}//${window.location.hostname}${port}/`;
}

// Authentication State
let currentUser = null;
let authListeners = [];

// Initialize auth state
async function initAuth() {
    try {
        console.log("Initializing Auth...");
        console.log("Current URL:", window.location.href);
        console.log("Hash:", window.location.hash);
        
        // Check for hash parameters (for email confirmation and password recovery)
        if (window.location.hash) {
            console.log("Hash detected:", window.location.hash);
            
            // Check if this is a password recovery
            if (window.location.hash.includes('type=recovery')) {
                console.log("Password recovery detected in hash");
                // Don't get session yet, let the user reset password
                setTimeout(() => {
                    if (window.showSection) {
                        window.showSection('reset-password');
                    }
                }, 100);
                return;
            }
        }

        const { data: { session }, error } = await supabaseClient.auth.getSession();
        
        if (error) {
            console.error("Error getting session:", error);
            return;
        }
        
        if (session) {
            console.log("Session found:", session.user.email);
            currentUser = session.user;
            await ensureUserInDatabase(session.user);
            notifyAuthListeners();
            
            // Clean up URL if it has hash fragments
            if (window.location.hash) {
                window.history.replaceState(null, '', window.location.pathname);
            }
        }
        
        // Set up auth state change listener
        supabaseClient.auth.onAuthStateChange(async (event, session) => {
            console.log("Auth state changed:", event);
            
            if (event === 'SIGNED_IN' && session) {
                console.log("User signed in:", session.user.email);
                currentUser = session.user;
                await ensureUserInDatabase(session.user);
                notifyAuthListeners();
                
                setTimeout(() => {
                    alert('Successfully logged in!');
                    if (window.showSection) {
                        window.showSection('home');
                    }
                }, 500);
            } 
            else if (event === 'SIGNED_OUT') {
                console.log("User signed out");
                currentUser = null;
                notifyAuthListeners();
            } 
            else if (event === 'PASSWORD_RECOVERY') {
                console.log("Password recovery event detected");
                // This event is triggered when user clicks the reset link
                if (window.showSection) {
                    setTimeout(() => {
                        window.showSection('reset-password');
                    }, 100);
                }
            }
        });

    } catch (err) {
        console.error("Auth initialization error:", err);
    }
}

// Ensure user exists in public users table
async function ensureUserInDatabase(user) {
    if (!user) return;
    
    try {
        const { data: existingUser, error: selectError } = await supabaseClient
            .from('users')
            .select('id')
            .eq('email', user.email)
            .maybeSingle();
        
        if (selectError && selectError.code !== 'PGRST116') {
            console.error("Error checking user:", selectError);
            return;
        }
        
        if (!existingUser) {
            const { error: insertError } = await supabaseClient
                .from('users')
                .insert([{
                    email: user.email,
                    full_name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                }]);
            
            if (insertError) {
                console.error("Error creating user:", insertError);
            } else {
                console.log("User created in database:", user.email);
            }
        }
    } catch (err) {
        console.error("Error in ensureUserInDatabase:", err);
    }
}

// Notify all listeners
function notifyAuthListeners() {
    authListeners.forEach(listener => listener(currentUser));
}

// Add auth state change listener
function onAuthChange(listener) {
    authListeners.push(listener);
    listener(currentUser);
    return () => {
        authListeners = authListeners.filter(l => l !== listener);
    };
}

// Sign up new user
async function signUp(email, password, userData = {}) {
    try {
        const baseUrl = getBaseUrl();
        console.log("Using redirect URL:", baseUrl);
        
        const { data, error } = await supabaseClient.auth.signUp({
            email: email,
            password: password,
            options: {
                data: {
                    full_name: userData.full_name || email.split('@')[0],
                    ...userData
                },
                emailRedirectTo: baseUrl + 'index.html'
            }
        });
        
        if (error) throw error;
        
        return {
            success: true,
            user: data.user,
            needsConfirmation: true,
            message: "Sign up successful! Please check your email (including spam folder) to confirm your account."
        };
    } catch (error) {
        console.error("Sign up error:", error);
        return {
            success: false,
            error: error.message
        };
    }
}

// Sign in existing user
async function signIn(email, password) {
    try {
        const { data, error } = await supabaseClient.auth.signInWithPassword({
            email: email,
            password: password
        });
        
        if (error) {
            if (error.message.includes('Email not confirmed')) {
                return {
                    success: false,
                    needsConfirmation: true,
                    error: "Please confirm your email address first. Check your inbox (including spam folder)."
                };
            }
            throw error;
        }
        
        return {
            success: true,
            user: data.user,
            message: "Login successful!"
        };
    } catch (error) {
        console.error("Sign in error:", error);
        return {
            success: false,
            error: error.message
        };
    }
}

// Resend confirmation email
async function resendConfirmation(email) {
    try {
        const baseUrl = getBaseUrl();
        const { error } = await supabaseClient.auth.resend({
            type: 'signup',
            email: email,
            options: {
                emailRedirectTo: baseUrl + 'index.html'
            }
        });
        
        if (error) throw error;
        
        return {
            success: true,
            message: "Confirmation email resent! Please check your spam folder."
        };
    } catch (error) {
        console.error("Resend error:", error);
        return {
            success: false,
            error: error.message
        };
    }
}

// Sign out
async function signOut() {
    try {
        const { error } = await supabaseClient.auth.signOut();
        if (error) throw error;
        return { success: true, message: "Signed out successfully!" };
    } catch (error) {
        return { success: false, error: error.message };
    }
}

// Reset password
async function resetPassword(email) {
    try {
        const baseUrl = getBaseUrl();
        console.log("Sending reset email to:", email);
        console.log("With redirect URL:", baseUrl + 'index.html');
        
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, {
            redirectTo: baseUrl + 'index.html'
        });
        
        if (error) {
            console.error("Reset password error:", error);
            throw error;
        }
        
        return {
            success: true,
            message: "Password reset email sent! Please check your inbox (including spam folder)."
        };
    } catch (error) {
        console.error("Reset password error:", error);
        return {
            success: false,
            error: error.message
        };
    }
}

// Update password after reset
async function updatePassword(newPassword) {
    try {
        const { data, error } = await supabaseClient.auth.updateUser({
            password: newPassword
        });
        
        if (error) throw error;
        
        return {
            success: true,
            message: "Password updated successfully! You can now login with your new password."
        };
    } catch (error) {
        console.error("Update password error:", error);
        return {
            success: false,
            error: error.message
        };
    }
}

// Get current user
function getCurrentUser() {
    return currentUser;
}

// Check if authenticated
function isAuthenticated() {
    return currentUser !== null;
}

// Export all functions
window.Auth = {
    init: initAuth,
    onAuthChange,
    signUp,
    signIn,
    signOut,
    resetPassword,
    updatePassword,
    resendConfirmation,
    getCurrentUser,
    isAuthenticated,
    supabase: supabaseClient
};

// Auto-initialize
document.addEventListener('DOMContentLoaded', initAuth);