import { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { yupResolver } from '@hookform/resolvers/yup';
import * as yup from 'yup';
import { useAppDispatch, useAppSelector } from '../../app/hooks.js';
import { authActions } from '../../features/auth/authSlice.js';
import { useRegisterMutation } from '../../services/authApi.js';
import './AuthPage.css';

const roles = ['trainee', 'trainer', 'gym-owner', 'seller'];
const genderOptions = ['male', 'female', 'others'];

const baseSchema = {
  firstName: yup
    .string()
    .matches(/^[A-Za-z]+$/, 'First name must contain only letters')
    .required('First name is required'),
  lastName: yup
    .string()
    .matches(/^[A-Za-z]+$/, 'Last name must contain only letters')
    .required('Last name is required'),
  age: yup
    .number()
    .typeError('Age must be a number')
    .integer('Age must be a whole number')
    .min(14, 'Age must be at least 14')
    .max(60, 'Age must be 60 or below')
    .required('Age is required'),
  gender: yup
    .string()
    .oneOf(genderOptions, 'Select a valid gender')
    .required('Gender is required'),
  email: yup
    .string()
    .required('Email is required')
    .matches(/^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/, 'Provide a valid email'),
  password: yup
    .string()
    .min(8, 'Password must have at least 8 characters')
    .matches(
      /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^\w\s])(?!.*\s).{8,}$/,
      'Password needs upper, lower, number, special char, and no spaces'
    )
    .required('Password is required'),
  confirmPassword: yup
    .string()
    .oneOf([yup.ref('password'), null], 'Passwords must match')
    .required('Confirm your password'),
  role: yup.string().oneOf(roles).required('Select a role'),
};

const schema = yup.object().shape(baseSchema).noUnknown();

const RegisterPage = () => {
  const dispatch = useAppDispatch();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const preselectedRole = searchParams.get('role');
  const [registerMutation, { isLoading }] = useRegisterMutation();
  const { status, error } = useAppSelector((state) => state.auth);

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: yupResolver(schema),
    defaultValues: {
      role: preselectedRole && roles.includes(preselectedRole) ? preselectedRole : 'trainee',
      amenities: [],
      age: 18,
      gender: 'male',
    },
  });

  useEffect(() => {
    dispatch(authActions.clearAuthFeedback());
  }, [dispatch]);

  const onSubmit = async (values) => {
    const payload = { ...values, age: Number(values.age) };
    if (payload.confirmPassword) delete payload.confirmPassword;

    try {
      dispatch(authActions.authPending());
      const apiResponse = await registerMutation(payload).unwrap();
      const authPayload = apiResponse?.data ?? apiResponse;

      dispatch(authActions.authSuccess(authPayload));
      navigate(`/dashboard/${authPayload?.user?.role ?? 'trainee'}`);
    } catch (err) {
      dispatch(authActions.authFailure(err?.data?.message ?? 'Registration failed'));
    }
  };

  return (
    <div className="auth-page">
      <div className="auth-layout auth-layout--register">
        <aside className="auth-hero auth-hero--register">
          <p className="auth-hero__kicker">For Everyone in Fitness</p>
          <h1>One Platform. Every Role.</h1>
          <p className="auth-hero__lede">Whether you're training, teaching, or managing a gym, FitSync powers your potential.</p>
          <div className="auth-hero__pill-row">
            <span className="auth-pill">Trainees</span>
            <span className="auth-pill">Trainers</span>
            <span className="auth-pill">Gym Owners</span>
          </div>
          <ul className="auth-hero__points">
            <li><strong>Trainees:</strong> Find top coaches and track your progress.</li>
            <li><strong>Trainers:</strong> Manage clients, bookings, and payments.</li>
            <li><strong>Owners:</strong> Streamline operations and grow your gym.</li>
          </ul>
        </aside>

        <form className="auth-card" onSubmit={handleSubmit(onSubmit)}>
          <div className="auth-card__header">
            <h1>Create your account</h1>
            <p className="auth-card__subtitle">Join FitSync and unlock role-specific dashboards.</p>
          </div>

          <label>
            <span>Role</span>
            <select {...register('role')}>
              {roles.map((option) => (
                <option key={option} value={option}>
                  {option.replace('-', ' ')}
                </option>
              ))}
            </select>
            {errors.role && <p className="input-error">{errors.role.message}</p>}
          </label>

          <div className="auth-card__grid">
            <label>
              <span>First name</span>
              <input type="text" {...register('firstName')} placeholder="Alex" autoComplete="given-name" />
              {errors.firstName && <p className="input-error">{errors.firstName.message}</p>}
            </label>
            <label>
              <span>Last name</span>
              <input type="text" {...register('lastName')} placeholder="Morgan" autoComplete="family-name" />
              {errors.lastName && <p className="input-error">{errors.lastName.message}</p>}
            </label>
          </div>

          <div className="auth-card__grid">
            <label>
              <span>Age</span>
              <input
                type="number"
                min="14"
                max="60"
                {...register('age', { valueAsNumber: true })}
                placeholder="18"
              />
              {errors.age && <p className="input-error">{errors.age.message}</p>}
            </label>
            <label>
              <span>Gender</span>
              <select {...register('gender')}>
                {genderOptions.map((option) => (
                  <option key={option} value={option}>
                    {option.charAt(0).toUpperCase() + option.slice(1)}
                  </option>
                ))}
              </select>
              {errors.gender && <p className="input-error">{errors.gender.message}</p>}
            </label>
          </div>

          <label>
            <span>Email</span>
            <input type="email" {...register('email')} placeholder="you@example.com" autoComplete="email" />
            {errors.email && <p className="input-error">{errors.email.message}</p>}
          </label>

          <div className="auth-card__grid">
            <label>
              <span>Password</span>
              <input type="password" {...register('password')} placeholder="********" autoComplete="new-password" />
              {errors.password && <p className="input-error">{errors.password.message}</p>}
            </label>
            <label>
              <span>Confirm password</span>
              <input type="password" {...register('confirmPassword')} placeholder="********" autoComplete="new-password" />
              {errors.confirmPassword && <p className="input-error">{errors.confirmPassword.message}</p>}
            </label>
          </div>


          {status === 'failed' && <p className="form-error">{error}</p>}

          <button type="submit" className="primary-button" disabled={isLoading}>
            {isLoading ? 'Creating account...' : 'Create account'}
          </button>

          <p className="auth-card__switch">
            Already have an account? <Link to="/auth/login">Sign in</Link>
          </p>
        </form>
      </div>
    </div>
  );
};

export default RegisterPage;
