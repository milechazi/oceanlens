<template>
	<view class="auth-field">
		<view v-if="label" class="field-label">{{ label }}</view>
		<view class="field-box" :class="{ 'has-error': !!error }">
			<input class="field-input" :type="inputType" :password="password && !visible" :value="modelValue"
				:placeholder="placeholder" :maxlength="maxlength" :confirm-type="confirmType"
				placeholder-class="field-placeholder" @input="onInput" @confirm="onConfirm" @focus="onFocus"
				@blur="onBlur" />
			<view v-if="password" class="eye" @click.stop="toggle">
				<text class="eye-text">{{ visible ? '🙈' : '👁' }}</text>
			</view>
		</view>
		<view class="field-error" :class="{ 'error-shake': !!error }">{{ error || '' }}</view>
	</view>
</template>

<script>
	export default {
		name: 'AuthField',
		props: {
			label: {
				type: String,
				default: ''
			},
			modelValue: {
				type: String,
				default: ''
			},
			placeholder: {
				type: String,
				default: ''
			},
			password: {
				type: Boolean,
				default: false
			},
			visible: {
				type: Boolean,
				default: false
			},
			error: {
				type: String,
				default: ''
			},
			maxlength: {
				type: Number,
				default: 20
			},
			confirmType: {
				type: String,
				default: 'done'
			}
		},
		computed: {
			inputType() {
				return 'text'
			}
		},
		methods: {
			onInput(event) {
				const value = event && event.detail ? event.detail.value : ''
				this.$emit('update:modelValue', value)
			},
			onConfirm(event) {
				this.$emit('confirm', event)
			},
			onFocus(event) {
				this.$emit('focus', event)
			},
			onBlur(event) {
				this.$emit('blur', event)
			},
			toggle() {
				this.$emit('update:visible', !this.visible)
			}
		}
	}
</script>

<style scoped>
	.auth-field {
		margin-bottom: 18rpx;
	}

	.field-label {
		margin-bottom: 12rpx;
		font-size: 26rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.field-box {
		display: flex;
		align-items: center;
		height: 96rpx;
		padding: 0 24rpx;
		background-color: var(--cxk-input-bg, #f4f9fc);
		border: 2rpx solid var(--cxk-surface-border, rgba(14, 116, 144, 0.12));
		border-radius: 16rpx;
	}

	.field-box.has-error {
		background-color: #FFF6F5;
		border-color: #E86A5E;
	}

	[data-texture="abyss"] .field-box.has-error {
		background-color: rgba(127, 29, 29, 0.28);
		border-color: rgba(248, 113, 113, 0.68);
	}

	.field-input {
		flex: 1;
		height: 96rpx;
		font-size: 30rpx;
		color: var(--cxk-text-main, #0f2942);
	}

	.field-placeholder {
		color: var(--cxk-text-muted, #647d96);
	}

	.eye {
		display: flex;
		align-items: center;
		justify-content: center;
		width: 64rpx;
		height: 64rpx;
		margin-left: 8rpx;
	}

	.eye-text {
		font-size: 30rpx;
	}

	.field-error {
		min-height: 32rpx;
		margin-top: 6rpx;
		font-size: 22rpx;
		line-height: 32rpx;
		color: #D9534F;
	}
</style>
