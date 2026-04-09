import PropTypes from 'prop-types';
import { Field, reduxForm } from 'redux-form';
import FormField from '../../../components/forms/FormField.jsx';
import '../Dashboard.css';

import { renderCategoryOptions, validateProductForm } from './helpers.js';

const filePropType = typeof File !== 'undefined' ? PropTypes.instanceOf(File) : PropTypes.any;

const renderImageField = ({
  input,
  meta,
  label,
  disabled,
  accept,
  onImageSelect,
  selectedFiles,
  existingImages,
  maxImages,
  remainingImageSlots,
}) => {
  const showError = Boolean(meta?.touched && meta?.error);
  const selectedCount = Array.isArray(selectedFiles) ? selectedFiles.length : 0;
  const retainedCount = Array.isArray(existingImages) ? existingImages.length : 0;
  const totalImages = selectedCount + retainedCount;

  const handleBlur = () => {
    if (typeof input.onBlur === 'function') {
      input.onBlur(input.value);
    }
  };

  const handleChange = (event) => {
    const files = Array.from(event.target.files ?? []);
    onImageSelect?.(files);

    const nextValue = files.length ? 'gallery-ready' : input.value;
    input.onChange(nextValue);
    if (typeof input.onBlur === 'function') {
      input.onBlur(nextValue);
    }

    event.target.value = '';
  };

  return (
    <div className={`form-field${showError ? ' form-field--error' : ''}`}>
      <label>
        <span className="form-field__label">{label}</span>
        <input
          name={input.name}
          type="file"
          accept={accept}
          disabled={disabled}
          multiple
          onChange={handleChange}
          onBlur={handleBlur}
          onFocus={typeof input.onFocus === 'function' ? input.onFocus : undefined}
        />
      </label>
      <small className="form-field__hint">
        {totalImages
          ? `${totalImages} image${totalImages > 1 ? 's' : ''} ready. First image becomes the cover photo.`
          : `Upload up to ${maxImages} product images.`}
        {remainingImageSlots > 0 ? ` ${remainingImageSlots} slot${remainingImageSlots > 1 ? 's' : ''} left.` : ' Gallery is full.'}
      </small>
      {showError ? <small className="form-field__error">{meta.error}</small> : null}
    </div>
  );
};

const SellerProductFormComponent = ({
  handleSubmit,
  submitting,
  onCancel,
  isEditing,
  error,
  submitSucceeded,
  onImageSelect,
  selectedFiles,
  previewUrls,
  existingImages,
  onRemoveSelectedImage,
  onRemoveExistingImage,
  maxImages,
  remainingImageSlots,
}) => (
  <form className="dashboard-form" onSubmit={handleSubmit}>
    <div className="form-grid">
      <Field
        name="name"
        component={FormField}
        label="Product name"
        placeholder="E.g. Muscle recovery whey"
      />
      <Field
        name="category"
        component={FormField}
        label="Category"
        as="select"
      >
        {renderCategoryOptions()}
      </Field>
      <Field
        name="mrp"
        component={FormField}
        label="MRP (₹)"
        placeholder="List price"
        type="number"
        step="0.01"
        min="0"
      />
      <Field
        name="price"
        component={FormField}
        label="Selling price (₹)"
        placeholder="Optional if no discount"
        type="number"
        step="0.01"
        min="0"
      />
      <Field
        name="stock"
        component={FormField}
        label="Stock"
        type="number"
        min="0"
        placeholder="Units available"
      />
    </div>

    <Field
      name="description"
      component={FormField}
      label="Description"
      as="textarea"
      placeholder="Tell customers what makes this product shine"
    />

    <div className="form-grid">
      <Field
        name="image"
        component={renderImageField}
        label={isEditing ? 'Product gallery' : 'Product images'}
        accept="image/*"
        disabled={submitting}
        onImageSelect={onImageSelect}
        selectedFiles={selectedFiles}
        existingImages={existingImages}
        maxImages={maxImages}
        remainingImageSlots={remainingImageSlots}
      />
      {selectedFiles.length ? (
        <div className="form-field form-field--static">
          <span className="form-field__label">New images</span>
          <div className="seller-product-images__grid">
            {previewUrls.map((previewUrl, index) => (
              <div key={`${previewUrl}-${index}`} className="seller-product-images__card">
                <img
                  src={previewUrl}
                  alt={`Selected product preview ${index + 1}`}
                  className="seller-product-images__thumbnail"
                  loading="lazy"
                />
                <div className="seller-product-images__card-body">
                  <strong>{selectedFiles[index]?.name ?? `Image ${index + 1}`}</strong>
                  <span>New upload</span>
                </div>
                <button
                  type="button"
                  className="seller-product-images__remove"
                  onClick={() => onRemoveSelectedImage(index)}
                  disabled={submitting}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      {isEditing && existingImages.length ? (
        <div className="form-field form-field--static">
          <span className="form-field__label">Current gallery</span>
          <div className="seller-product-images__grid">
            {existingImages.map((imageUrl, index) => (
              <div key={imageUrl} className="seller-product-images__card">
                <img
                  src={imageUrl}
                  alt={`Current product image ${index + 1}`}
                  className="seller-product-images__thumbnail"
                  loading="lazy"
                />
                <div className="seller-product-images__card-body">
                  <strong>{index === 0 ? 'Cover image' : `Gallery image ${index + 1}`}</strong>
                  <span>Saved on product</span>
                </div>
                <button
                  type="button"
                  className="seller-product-images__remove"
                  onClick={() => onRemoveExistingImage(imageUrl)}
                  disabled={submitting}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
          <small className="seller-product-images__note">Keep at least one image. The first remaining image will be used as the product cover.</small>
        </div>
      ) : null}
    </div>

    <div className="form-grid">
      <Field
        name="status"
        component={FormField}
        label="Stock status"
        as="select"
      >
        <option value="available">Available</option>
        <option value="out-of-stock">Out of stock</option>
      </Field>
    </div>

    {error ? <div className="form-error">{error}</div> : null}
    {submitSucceeded && !error ? (
      <div className="form-success">Product saved.</div>
    ) : null}

    <div className="button-row">
      <button type="submit" disabled={submitting}>
        {submitting ? 'Saving…' : isEditing ? 'Update product' : 'Add product'}
      </button>
      <button type="button" onClick={onCancel} className="secondary-button" disabled={submitting}>
        Cancel
      </button>
    </div>
  </form>
);

SellerProductFormComponent.propTypes = {
  handleSubmit: PropTypes.func.isRequired,
  submitting: PropTypes.bool,
  onCancel: PropTypes.func.isRequired,
  isEditing: PropTypes.bool,
  error: PropTypes.string,
  submitSucceeded: PropTypes.bool,
  initialValues: PropTypes.shape({
    image: PropTypes.string,
  }),
  onImageSelect: PropTypes.func.isRequired,
  selectedFiles: PropTypes.arrayOf(filePropType),
  previewUrls: PropTypes.arrayOf(PropTypes.string),
  existingImages: PropTypes.arrayOf(PropTypes.string),
  onRemoveSelectedImage: PropTypes.func.isRequired,
  onRemoveExistingImage: PropTypes.func.isRequired,
  maxImages: PropTypes.number,
  remainingImageSlots: PropTypes.number,
};

SellerProductFormComponent.defaultProps = {
  submitting: false,
  isEditing: false,
  error: null,
  submitSucceeded: false,
  initialValues: null,
  selectedFiles: [],
  previewUrls: [],
  existingImages: [],
  maxImages: 6,
  remainingImageSlots: 6,
};

const SellerProductForm = reduxForm({
  form: 'sellerProduct',
  enableReinitialize: true,
  keepDirtyOnReinitialize: false,
  destroyOnUnmount: false,
  validate: validateProductForm,
  initialValues: {
    status: 'available',
  },
})(SellerProductFormComponent);

export default SellerProductForm;
